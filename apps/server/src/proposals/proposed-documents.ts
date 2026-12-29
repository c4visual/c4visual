import type { ProposedDocument } from "@c4visual/api-contract";
import {
  type AddDocument,
  type CompanyModel,
  type DocumentKey,
  documentKey,
  type InterviewOperation,
  suggestId,
} from "@c4visual/model";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { proposalChangeSummaries, proposalOperations, proposals } from "../db/schema.ts";
import type { ModelService } from "../model/model-service.ts";
import { noPendingInterviewSubmission } from "./store.ts";

type Models = Pick<ModelService, "resolve" | "compiledAside">;

/**
 * The documents that the open proposals for `target` add or change, by proposal, for a person who wants to know whether somebody is at one
 * already: those of {@link openDocuments}, and of a proposal with a commit of files (a text saved in the editor, an upload, a git
 * push) what the stored summary of its change says. That names no file for a new document, and only the first lines of a change that is
 * about more than documents, so such a proposal can hold a document that is not told here.
 */
export async function proposedDocuments(
  deps: { readonly db: Database; readonly models: Models },
  target: string,
): Promise<ProposedDocument[]> {
  const [files, planned] = await Promise.all([
    changedByFiles(deps.db, target),
    openDocuments(deps, target),
  ]);
  const keyOf = ({ proposal, document }: ProposedDocument) => `${proposal} ${document}`;
  const known = new Set(planned.map(keyOf));
  return [...planned, ...files.filter((document) => !known.has(keyOf(document)))].sort(
    (a, b) => a.proposal - b.proposal,
  );
}

/**
 * The documents that the open operation proposals for `target` add or change, by proposal and in the order of their
 * operations (ADR-0049). Read from the stored operations: a proposal made of files (upload, editor, git push) says
 * nothing here. The Word import chooses ids and file names by it (ADR-0023, update 2026-12-27).
 *
 * An `addDocument` without an id does not say which one the planner gave it. The planner numbers a name that is taken, so
 * the number is worked out on the proposal's base; only such a proposal reads a model. It is a good guess, no record: a
 * document removed in the same proposal or before a refresh, or one from a commit of files, can make it another number.
 */
export async function openDocuments(
  { db, models }: { readonly db: Database; readonly models: Models },
  target: string,
): Promise<ProposedDocument[]> {
  const rows = await db
    .select({
      number: proposals.number,
      base: proposals.baseCommit,
      operations: proposalOperations.operations,
    })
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
  const found = new Map<string, ProposedDocument>();
  const bases = new Map<string, Promise<CompanyModel | undefined>>();
  const baseModel = (commit: string) => {
    const model = bases.get(commit) ?? modelAt(models, commit);
    bases.set(commit, model);
    return model;
  };
  for (const { number, base, operations } of rows) {
    for (const operation of operations) {
      const document =
        operation.op === "addDocument"
          ? added(
              operation,
              operation.id ??
                plannedId(operation, await baseModel(base), (key) => found.has(`${number} ${key}`)),
            )
          : documentOf(operation);
      if (document === undefined) continue;
      const key = `${number} ${document.document}`;
      found.set(key, { proposal: number, ...found.get(key), ...document });
    }
  }
  return [...found.values()];
}

/** What the change summaries of the open proposals for `target` say about documents, each summary of the proposal's present head. */
async function changedByFiles(db: Database, target: string): Promise<ProposedDocument[]> {
  const rows = await db
    .select({ proposal: proposals.number, lines: proposalChangeSummaries.summaries })
    .from(proposalChangeSummaries)
    .innerJoin(
      proposals,
      and(
        eq(proposals.number, proposalChangeSummaries.number),
        eq(proposals.headCommit, proposalChangeSummaries.commit),
      ),
    )
    .where(
      and(
        eq(proposals.status, "open"),
        eq(proposals.targetRef, target),
        noPendingInterviewSubmission(),
      ),
    )
    .orderBy(asc(proposals.number));
  return rows.flatMap(({ proposal, lines }) =>
    lines.flatMap((line): ProposedDocument[] => {
      if (!("kind" in line) || line.kind !== "document") return [];
      const document = line.key as DocumentKey;
      return [{ proposal, document, ...(line.change === "added" ? { name: line.name } : {}) }];
    }),
  );
}

/**
 * The model of `commit`, not kept in memory. None for one that is gone (a partial restore) or that cannot be read now (a
 * busy compile pool): the list is still worth more without the number than no list.
 */
async function modelAt(models: Models, commit: string): Promise<CompanyModel | undefined> {
  try {
    const known = await models.resolve(commit);
    return known === null ? undefined : (await models.compiledAside(known)).model;
  } catch {
    return undefined;
  }
}

/** The id `planAddDocument` gives a document that names none. */
function plannedId(
  { department, name }: AddDocument,
  model: CompanyModel | undefined,
  isProposed: (key: string) => boolean,
): string {
  const isTaken = (id: string) => {
    const key = documentKey(department, id);
    return isProposed(key) || (model !== undefined && Object.hasOwn(model.elements, key));
  };
  return suggestId(name, isTaken, "document");
}

function added({ department, name, file }: AddDocument, id: string): Proposed {
  return {
    document: documentKey(department, id),
    name,
    ...(file === undefined ? {} : { file }),
  };
}

type Proposed = Omit<ProposedDocument, "proposal">;

function documentOf(operation: InterviewOperation): Proposed | undefined {
  switch (operation.op) {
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
