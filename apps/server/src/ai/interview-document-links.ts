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
import type {
  InterviewDocumentPlaces,
  InterviewReadDocument,
  InterviewSessionOpenPoint,
} from "./session-types.ts";

/**
 * Where an interview puts the documents it reads (ADR-0017 and ADR-0022, updates 2026-12-28): one
 * `setDocumentField` with `describes` per document, always the last operations of the intent. They are
 * planned after every process is as the draft wants it, so a link follows its step through a redraw, and one
 * whose step or process is gone is dropped with a point that says so. The session keeps the interview's own places apart
 * (`InterviewDocumentPlaces`), since the operation also names the lines `main` has. Pure functions; the planner
 * (`interview-draft-plan.ts`) applies the operations.
 */
export type DocumentLink = SetDocumentField & { readonly describes: readonly DocumentTarget[] };

type Compiled = Pick<CompileResult, "model" | "bpmnCoverage">;

export function isDocumentLink(operation: InterviewOperation): operation is DocumentLink {
  return operation.op === "setDocumentField" && operation.describes !== undefined;
}

const sameTarget = (a: DocumentTarget, b: DocumentTarget) =>
  a.target === b.target && a.step === b.step;

function describedBy(model: CompanyModel, document: DocumentKey): readonly DocumentTarget[] {
  const element = model.elements[document];
  return element?.kind === "document" ? element.describes : [];
}

const plain = ({ target, step }: DocumentTarget): DocumentTarget => ({
  target,
  ...(step === undefined ? {} : { step }),
});

const has = (lines: readonly DocumentTarget[], line: DocumentTarget) =>
  lines.some((other) => sameTarget(other, line));

/** Of `places` those `main` does not say already: a line somebody else wrote is never the interview's own. */
export function ownPlaces(
  base: CompanyModel,
  document: DocumentKey,
  places: readonly DocumentTarget[],
): DocumentTarget[] {
  const lines = describedBy(base, document);
  return places.filter((place) => !has(lines, place)).map(plain);
}

/**
 * The operation that adds the interview's `places` to the lines the document has in `model`: `main`, or the draft
 * without places, where a removed step took its lines along. Those lines stay as they are written.
 */
export function placesOperation(
  model: CompanyModel,
  { document, places }: InterviewDocumentPlaces,
): DocumentLink {
  return {
    op: "setDocumentField",
    document,
    describes: [...describedBy(model, document).map(plain), ...places],
  };
}

/**
 * Whether a confirmed `link` still only adds the interview's own `places` on `base`, seen on the draft it gives. A
 * line of `main` may only be missing because the draft itself takes its step away, and no line may be there that
 * `main` has no longer and the interview never asked for. `places` is unknown while a stored consent is verified on its
 * own base, where nothing can have moved.
 */
export function addsOnly(
  link: DocumentLink,
  base: Compiled,
  draft: Compiled,
  department: OrgKey,
  places: readonly InterviewDocumentPlaces[] | undefined,
): boolean {
  const lines = describedBy(base.model, link.document);
  const own = places?.find(({ document }) => document === link.document)?.places ?? [];
  return (
    lines.every(
      (line) =>
        has(link.describes, line) ||
        (missingPart(draft, department, line) !== undefined &&
          missingPart(base, department, line) === undefined),
    ) &&
    (places === undefined ||
      link.describes.every((target) => has(lines, target) || has(own, target)))
  );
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
