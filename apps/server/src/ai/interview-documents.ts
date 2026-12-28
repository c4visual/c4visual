import {
  INTERVIEW_DOCUMENT_LIMITS,
  type InterviewDocumentRefusal,
  type InterviewDocuments,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  elementsOfKind,
  isElementKey,
  type ModelDocument,
  type OrgKey,
  replacePictures,
} from "@c4visual/model";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { InterviewReadDocument } from "./session-types.ts";

/**
 * The documents an interview drafts a process from (ADR-0017, update 2026-12-28, #579): which ones may be
 * chosen, and their texts as the interview reads them. The texts are read once, at the first call, and
 * frozen in the provider history; the session's content keeps beside them which text that was
 * (`InterviewReadDocument`), so a newer one on `main` is noticed before the proposal is sent.
 */

/** One document as the provider reads it: its text in full, or why there is none. */
export type InterviewDocumentText =
  | {
      readonly document: DocumentKey;
      readonly name: string;
      readonly kind?: string;
      readonly text: string;
    }
  /** `main` has it no longer, or it has a place or no text here since the invitation. */
  | { readonly document: DocumentKey; readonly found: false }
  /** Its text no longer fits beside the others (`INTERVIEW_DOCUMENT_LIMITS`): never cut, left out whole. */
  | { readonly document: DocumentKey; readonly name: string; readonly tooLong: true };

type TextReader = Pick<ModelService, "readBlobs">;

/** What of a text is sent: pictures only as their descriptions (ADR-0017). */
export function documentTextForInterview(text: string): string {
  return replacePictures(text, ({ alt }) =>
    alt.trim() === "" ? "[picture]" : `[picture: ${alt.trim()}]`,
  );
}

const bytesOf = (text: string) => Buffer.byteLength(text, "utf8");

function documentOf(model: CompanyModel, key: DocumentKey): ModelDocument | undefined {
  const element = model.elements[key];
  return element?.kind === "document" ? element : undefined;
}

/** Why `document` cannot be one an interview of `department` starts from; `undefined`: it can. */
function refusalOf(
  document: ModelDocument | undefined,
  department: OrgKey,
): InterviewDocumentRefusal | undefined {
  if (document === undefined || document.department !== department)
    return "document_not_in_department";
  if (document.content === undefined) return "document_without_text";
  if (document.describes.length > 0) return "document_has_process";
  return undefined;
}

/** The texts of `documents` by their content id, as they are sent; one that is not UTF-8 is absent. */
async function textsOf(
  models: TextReader,
  documents: readonly ModelDocument[],
): Promise<ReadonlyMap<string, string>> {
  const ids = documents.flatMap(({ content }) => (content === undefined ? [] : [content]));
  const texts = new Map<string, string>();
  for (const [id, text] of await models.readBlobs(new Set(ids)))
    if (text !== null) texts.set(id, documentTextForInterview(text));
  return texts;
}

/** The documents of `department` an interview can start from, each with the size of its text. */
export async function interviewDocumentChoices(
  models: TextReader,
  model: CompanyModel,
  department: OrgKey,
): Promise<{ readonly document: DocumentKey; readonly bytes: number }[]> {
  const documents = elementsOfKind(model, "document").filter(
    (document) => refusalOf(document, department) === undefined,
  );
  const texts = await textsOf(models, documents);
  return documents.flatMap(({ key, content }) => {
    const text = content === undefined ? undefined : texts.get(content);
    return text === undefined ? [] : [{ document: key as DocumentKey, bytes: bytesOf(text) }];
  });
}

/** The bytes of the texts an invitation names, by key, as they would be sent now; `null` for one that cannot be read. */
export async function interviewDocumentSizes(
  models: TextReader,
  model: CompanyModel,
  department: OrgKey,
  documents: readonly DocumentKey[],
): Promise<ReadonlyMap<string, number | null>> {
  const texts = await readTexts(models, model, department, documents);
  return new Map(
    documents.map((key) => {
      const text = texts.get(key);
      return [key, text === undefined ? null : bytesOf(text.text)];
    }),
  );
}

/** The texts of `documents` that can still be read, by key. */
async function readTexts(
  models: TextReader,
  model: CompanyModel,
  department: OrgKey,
  documents: readonly DocumentKey[],
) {
  const usable = documents.flatMap((key) => {
    const document = documentOf(model, key);
    return document !== undefined && refusalOf(document, department) === undefined
      ? [document]
      : [];
  });
  const contents = await textsOf(models, usable);
  const texts = new Map<string, { readonly document: ModelDocument; readonly text: string }>();
  for (const document of usable) {
    const text = contents.get(document.content ?? "");
    if (text !== undefined) texts.set(document.key, { document, text });
  }
  return texts;
}

/** Refuses a choice of documents `main` does not allow, naming the first document to blame. */
export async function requireInterviewDocuments(
  models: TextReader,
  model: CompanyModel,
  department: OrgKey,
  documents: InterviewDocuments,
): Promise<void> {
  const refuse = (reason: InterviewDocumentRefusal, document?: DocumentKey) =>
    new ApiProblem(
      reason === "document_not_in_department" ? "not_found" : "conflict",
      "The interview cannot start from these documents",
      { reason, ...(document === undefined ? {} : { document }) },
    );
  const chosen = documents.map((key) => {
    const document = documentOf(model, key);
    const refusal = refusalOf(document, department);
    if (document === undefined || refusal !== undefined)
      throw refuse(refusal ?? "document_not_in_department", key);
    return document;
  });
  const texts = await textsOf(models, chosen);
  let bytes = 0;
  for (const document of chosen) {
    const text = texts.get(document.content ?? "");
    if (text === undefined) throw refuse("document_without_text", document.key as DocumentKey);
    bytes += bytesOf(text);
  }
  if (bytes > INTERVIEW_DOCUMENT_LIMITS.textBytes) throw refuse("documents_too_long");
}

/** The texts an interview reads on `model` (its accepted base) at its first call, in the documents' order. */
export async function readInterviewDocuments(
  models: TextReader,
  model: CompanyModel,
  department: OrgKey,
  documents: readonly DocumentKey[],
): Promise<{
  readonly texts: readonly InterviewDocumentText[];
  readonly read: readonly InterviewReadDocument[];
}> {
  const found = await readTexts(models, model, department, documents);
  const texts: InterviewDocumentText[] = [];
  const read: InterviewReadDocument[] = [];
  let left: number = INTERVIEW_DOCUMENT_LIMITS.textBytes;
  for (const key of documents) {
    const entry = found.get(key);
    const content = entry?.document.content;
    if (entry === undefined || content === undefined) {
      texts.push({ document: key, found: false });
      continue;
    }
    const { text } = entry;
    const { name, documentKind: kind } = entry.document;
    if (bytesOf(text) > left) {
      texts.push({ document: key, name, tooLong: true });
      continue;
    }
    left -= bytesOf(text);
    texts.push({ document: key, name, ...(kind === undefined ? {} : { kind }), text });
    read.push({ document: key, name, content });
  }
  return { texts, read };
}

/** The document keys of a stored row; a value the contract no longer reads is left out, never a guess. */
export function documentsOf(row: { readonly documents: readonly string[] }): DocumentKey[] {
  return row.documents.filter((key): key is DocumentKey => isElementKey(key, "document"));
}
