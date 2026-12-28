/**
 * The documents chunk (ADR-0013 update 2026-12-28): the documents of the workspace by name, kind and place, in one chunk and
 * only when there are any, so the pack of a company without documents stays the same byte for byte. It holds no text and
 * nothing of what the app records about one (approved, changed since, reports): the same commit must give the same pack.
 */

import {
  type CompanyModel,
  compareElementKeys,
  type DocumentKind,
  describedTarget,
  elementsOfKind,
} from "@c4visual/model";
import type { ChunkContent } from "./data";
import { type ContextPackNames, namesOf } from "./names";
import { code, inline, interpolate, type Render, ref } from "./render";

/** The id of the documents chunk. */
export const CONTEXT_PACK_DOCUMENTS_ID = "documents";

/** What a document describes: an element, or one step of a process. */
export interface DocumentPlaceData {
  readonly target: string;
  readonly step?: string;
  /** The step's display name. */
  readonly name?: string;
}

export interface DocumentEntryData {
  readonly document: string;
  readonly kind?: DocumentKind;
  /** The department that owns it; absent for one of the catalog. */
  readonly department?: string;
  readonly describes?: readonly DocumentPlaceData[];
}

export interface DocumentsData {
  /** By key. */
  readonly documents: readonly DocumentEntryData[];
  readonly names: ContextPackNames;
}

/** The chunk of the documents of `model`, none without a document. */
export function documentsContents(model: CompanyModel): ChunkContent[] {
  const documents = [...elementsOfKind(model, "document")]
    .sort((a, b) => compareElementKeys(a.key, b.key))
    .map((document): DocumentEntryData => {
      const describes = document.describes.flatMap((line): DocumentPlaceData[] => {
        const element = describedTarget(model, document, line);
        if (element === undefined) return [];
        const { step } = line;
        if (step === undefined || element.kind !== "process") return [{ target: element.key }];
        const name = element.steps.find(({ id }) => id === step)?.name;
        return [{ target: element.key, step, ...(name === undefined ? {} : { name }) }];
      });
      return {
        document: document.key,
        ...(document.documentKind === undefined ? {} : { kind: document.documentKind }),
        ...(document.department === undefined ? {} : { department: document.department }),
        ...(describes.length === 0 ? {} : { describes }),
      };
    });
  if (documents.length === 0) return [];
  const company = elementsOfKind(model, "company")[0];
  return [
    {
      id: CONTEXT_PACK_DOCUMENTS_ID,
      kind: "documents",
      title: company?.name ?? CONTEXT_PACK_DOCUMENTS_ID,
      data: { documents, names: namesOf(model, documents) },
    },
  ];
}

/** The lines of the documents chunk after its heading and id: one per document. */
export function documentsLines(render: Render, { documents }: DocumentsData): string[] {
  const { texts, enums } = render;
  return [
    texts.documentsIntro,
    "",
    ...documents.map(({ document, kind, department, describes = [] }) =>
      [
        `- ${ref(render, document)}`,
        ...(kind === undefined ? [] : [enums.documentKind[kind]]),
        ...(department === undefined ? [] : [ref(render, department)]),
        ...describes.map(({ target, step, name }) =>
          step === undefined
            ? ref(render, target)
            : interpolate(texts.step.inProcess, {
                step: name === undefined ? code(step) : `${inline(name)} (${code(step)})`,
                process: ref(render, target),
              }),
        ),
      ].join(" · "),
    ),
  ];
}
