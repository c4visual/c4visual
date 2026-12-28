import type { InterviewDraftPreview } from "@c4visual/api-contract";
import type { ElementKey, ModelElement } from "@c4visual/model";
import type { PreviewNames } from "../diagnostics/render";

/** Names come from the scoped real preview; catalog entries supply names, never invented facts. */
export function interviewPreviewNames(preview: InterviewDraftPreview): PreviewNames {
  const names: Record<string, string> = Object.fromEntries(
    preview.catalog.map(({ key, name }) => [key, name]),
  );
  const parents: Record<string, ElementKey> = {};
  const steps: Record<string, Record<string, string>> = {};
  for (const { document, name } of preview.documents ?? []) names[document] = name;
  for (const element of preview.elements) {
    names[element.key] = element.name;
    if ("parent" in element && element.parent !== undefined) parents[element.key] = element.parent;
    if (element.kind === "process")
      steps[element.key] = Object.fromEntries(
        element.steps.flatMap((step) => (step.name === undefined ? [] : [[step.id, step.name]])),
      );
  }
  return { names, parents, steps };
}
export function interviewElementName(
  preview: InterviewDraftPreview,
  key: string,
  fallback: string,
): string {
  return (
    preview.elements.find((element) => element.key === key)?.name ??
    preview.catalog.find((element) => element.key === key)?.name ??
    fallback
  );
}
export function interviewOwnElement(preview: InterviewDraftPreview, element: ModelElement) {
  return element.provenance.department === preview.department;
}
