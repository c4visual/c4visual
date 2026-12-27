import type { ProposedDocument } from "@c4visual/api-contract";
import { type DocumentKey, type InterviewOperation, suggestId } from "@c4visual/model";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { proposalOperations, proposals } from "../db/schema.ts";
import { noPendingInterviewSubmission } from "./store.ts";

/** A document an open proposal adds or changes, with the file its text gets there. */
export interface OpenDocument extends ProposedDocument {
  readonly file?: string;
}

/**
 * The documents that the open proposals for `target` add or change, by proposal and in the order of their
 * operations (ADR-0049). Read from the stored operations: a proposal made of files (upload, editor, git push) says
 * nothing here.
 */
export async function openDocuments(db: Database, target: string): Promise<OpenDocument[]> {
  const rows = await db
    .select({ number: proposals.number, operations: proposalOperations.operations })
    .from(proposalOperations)
    .innerJoin(proposals, eq(proposals.number, proposalOperations.number))
    .where(
      and(
        eq(proposals.status, "open"),
        eq(proposals.targetRef, target),
        noPendingInterviewSubmission(),
      ),
    )
    .orderBy(asc(proposals.number), asc(proposalOperations.id));
  const found = new Map<string, OpenDocument>();
  for (const { number, operations } of rows) {
    for (const operation of operations) {
      const document = documentOf(operation);
      if (document === undefined) continue;
      const key = `${number} ${document.document}`;
      found.set(key, { proposal: number, ...found.get(key), ...document });
    }
  }
  return [...found.values()];
}

function documentOf(operation: InterviewOperation): Omit<OpenDocument, "proposal"> | undefined {
  switch (operation.op) {
    case "addDocument": {
      const { department, name, file } = operation;
      // Without an id the planner made it from the name; one it had to number is missed.
      const id = operation.id ?? suggestId(name, new Set(), "document");
      return {
        document: documentKey(department, id),
        name,
        ...(file === undefined ? {} : { file }),
      };
    }
    case "renameDocument":
      return { document: operation.document, name: operation.name };
    case "setDocumentField":
      return {
        document: operation.document,
        ...(operation.file === undefined ? {} : { file: operation.file }),
      };
    case "removeDocument":
      return { document: operation.document };
    default:
      return undefined;
  }
}

/** The key of a document of a department (`org:<id>`), without one of the catalog. */
export function documentKey(department: string | undefined, id: string): DocumentKey {
  return department === undefined
    ? `document:${id}`
    : `document:${department.slice("org:".length)}.${id}`;
}
