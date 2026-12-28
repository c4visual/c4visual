import type { InterviewDocumentPoint, InterviewDraftPreview } from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import type {
  CompanyModel,
  DocumentKey,
  DocumentTarget,
  InterviewOperation,
  OrgKey,
  ProcessKey,
  SetDocumentField,
} from "@c4visual/model";
import type { InterviewReadDocument } from "./interview-documents.ts";
import type { InterviewSessionOpenPoint } from "./session-types.ts";

/**
 * Where an interview puts the documents it reads (ADR-0017 and ADR-0022, updates 2026-12-28): one
 * `setDocumentField` with `describes` per document, always the last operations of the intent. They are
 * planned after every process is as the draft wants it, so a link follows its step through a redraw, and one
 * whose step or process is gone is dropped with a point that says so. Pure functions; the planner
 * (`interview-draft-plan.ts`) applies the operations.
 */
export type DocumentLink = SetDocumentField & { readonly describes: readonly DocumentTarget[] };

type Compiled = Pick<CompileResult, "model" | "bpmnCoverage">;

export function isDocumentLink(operation: InterviewOperation): operation is DocumentLink {
  return operation.op === "setDocumentField" && operation.describes !== undefined;
}

export const sameTarget = (a: DocumentTarget, b: DocumentTarget) =>
  a.target === b.target && a.step === b.step;

function describedBy(model: CompanyModel, document: DocumentKey): readonly DocumentTarget[] {
  const element = model.elements[document];
  return element?.kind === "document" ? element.describes : [];
}

/** `wanted` with the lines `main` gives the document already: the interview only ever adds some. */
export function withBaseLines(base: CompanyModel, link: DocumentLink): DocumentLink {
  const lines = describedBy(base, link.document);
  return {
    op: "setDocumentField",
    document: link.document,
    describes: [
      ...lines.map(({ target, step }) => ({ target, ...(step === undefined ? {} : { step }) })),
      ...link.describes.filter((target) => !lines.some((line) => sameTarget(line, target))),
    ],
  };
}

/** Whether `link` would take away a line `main` gives the document. */
export function dropsBaseLine(base: CompanyModel, link: DocumentLink): boolean {
  return describedBy(base, link.document).some(
    (line) => !link.describes.some((target) => sameTarget(line, target)),
  );
}

/** Whether `link` says anything `main` does not say already. */
export function addsLine(base: CompanyModel, link: DocumentLink): boolean {
  const lines = describedBy(base, link.document);
  return link.describes.some((target) => !lines.some((line) => sameTarget(line, target)));
}

/** What `target` lacks in the drafted model: the process, or its step (a drawn task counts as one). */
export function missingPart(
  compiled: Compiled,
  department: OrgKey,
  { target, step }: DocumentTarget,
): "process_gone" | "step_gone" | undefined {
  const process = compiled.model.elements[target];
  if (process?.kind !== "process" || process.department !== department) return "process_gone";
  if (step === undefined || process.steps.some(({ id }) => id === step)) return undefined;
  const drawn = compiled.bpmnCoverage.find((coverage) => coverage.process === process.key);
  return drawn?.unmapped.includes(step) ? undefined : "step_gone";
}

/** The point that names a dropped line, with the names the draft showed before the change. */
export function droppedLinePoint(
  reason: "process_gone" | "step_gone",
  document: InterviewReadDocument,
  { target, step }: DocumentTarget,
  before: readonly (InterviewDraftPreview | CompanyModel | undefined)[],
): InterviewDocumentPoint {
  let process: string | undefined;
  let stepName: string | undefined;
  for (const model of before) {
    if (model === undefined) continue;
    const element = Array.isArray(model.elements)
      ? model.elements.find(({ key }) => key === target)
      : (model as CompanyModel).elements[target];
    if (element?.kind !== "process") continue;
    process ??= element.name;
    stepName ??= element.steps.find(({ id }) => id === step)?.name;
  }
  return {
    kind: "document",
    reason,
    document: document.document,
    documentName: document.name,
    process: process ?? target.slice("process:".length),
    ...(step === undefined ? {} : { step: stepName ?? step }),
  };
}

/** What `main` did to the texts the conversation read, by document. */
export function changedTextPoints(
  base: CompanyModel,
  documents: readonly InterviewReadDocument[],
): InterviewDocumentPoint[] {
  return documents.flatMap(({ document, name, content }): InterviewDocumentPoint[] => {
    const element = base.elements[document];
    const point = { kind: "document", document, documentName: name } as const;
    if (element?.kind !== "document") return [{ ...point, reason: "document_gone" }];
    return element.content === content ? [] : [{ ...point, reason: "text_changed" }];
  });
}

export const isDocumentPoint = (
  point: InterviewSessionOpenPoint,
): point is InterviewDocumentPoint => point.kind === "document";

/** A point that names a dropped line stays until the document gets another place; the others are told anew. */
export const isDroppedLine = (point: InterviewSessionOpenPoint): point is InterviewDocumentPoint =>
  isDocumentPoint(point) && (point.reason === "step_gone" || point.reason === "process_gone");

/** The documents of the draft and what each is about, for the preview (`InterviewDraftPreview.documents`). */
export function previewDocuments(
  model: CompanyModel,
  documents: readonly InterviewReadDocument[],
): NonNullable<InterviewDraftPreview["documents"]> {
  return documents.flatMap(({ document }) => {
    const element = model.elements[document];
    if (element?.kind !== "document") return [];
    return [
      {
        document,
        name: element.name,
        describes: element.describes.flatMap(({ target, step }) =>
          target.startsWith("process:")
            ? [{ process: target as ProcessKey, ...(step === undefined ? {} : { step }) }]
            : [],
        ),
      },
    ];
  });
}
