import {
  type AffectedDocumentState,
  type AffectedDocumentsResponse,
  type CompareQuery,
  refKind,
} from "@c4visual/api-contract";
import {
  affectedDocuments,
  type CompanyModel,
  type DocumentKey,
  diff,
  elementsOfKind,
  isDocumentPath,
  type ModelDocument,
  processReviewStatus,
} from "@c4visual/model";
import { type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { proposals } from "../db/schema.ts";
import { type CompareDependencies, comparedRefs, renamesSince } from "../model/compare.ts";
import { LruCache } from "../model/lru.ts";
import type { ModelService } from "../model/model-service.ts";
import { loadProposalByRef, noPendingInterviewSubmission } from "../proposals/store.ts";
import type { DocumentApprovals } from "./approvals.ts";

// „Betroffene Dokumente“ (#574): `affectedDocuments` of `@c4visual/model` says which documents a change touches and why;
// this adds how far each is, from the approvals, the confirmations and the open proposals. It records nothing.

export interface AffectedDocumentsDeps {
  readonly db: Database;
  readonly models: ModelService;
  readonly workspace: () => Promise<GitWorkspace>;
  readonly approvals: DocumentApprovals;
  readonly compare: CompareDependencies;
}

/** One document that merging a proposal would change: as it is called on the target, and in the proposal. */
interface ProposedChange {
  readonly there: DocumentKey | undefined;
  readonly here: DocumentKey | undefined;
}

/** Pairs of a target's and a proposal's head whose documents are kept in memory. */
const PAIRS = 200;

export class AffectedDocumentsService {
  private readonly deps: AffectedDocumentsDeps;
  private readonly pairs = new LruCache<string, readonly ProposedChange[]>(PAIRS);

  constructor(deps: AffectedDocumentsDeps) {
    this.deps = deps;
  }

  /** @throws ApiProblem `ref_not_found`, `unrelated_histories`, as the comparison itself */
  async list(query: CompareQuery): Promise<AffectedDocumentsResponse> {
    const { approvals, compare } = this.deps;
    const compared = await comparedRefs(compare, query);
    const { from, headCommit, baseCommit, renamedKeys } = compared;
    const before = compared.fromSide.result;
    const after = compared.toSide.result;
    // In `fork` mode the base went on without this change; a direct comparison starts at the base itself.
    const base =
      query.mode === "fork" && baseCommit !== from
        ? {
            model: (await this.deps.models.compiledCommit(baseCommit)).model,
            renamedKeys: await renamesSince(compare, from, baseCommit),
          }
        : undefined;
    const { documents, processes } = affectedDocuments(before, after, {
      renamedKeys,
      ...(base === undefined ? {} : { base }),
    });

    const judged = documentsAt(after.model, [
      ...documents.filter(({ removed }) => !removed).map(({ document }) => document),
      ...processes.flatMap(({ testCases }) => testCases),
    ]);
    const marks = new Map(
      judged.some(({ content }) => content !== undefined)
        ? (await approvals.statesAt(query.head, headCommit)).map((one) => [one.document, one])
        : [],
    );
    const changed = new Set(
      documents.filter(({ sameText }) => !sameText).map(({ document }) => document),
    );
    const [confirmed, waiting] = await Promise.all([
      approvals.confirmedSince(
        headCommit,
        from,
        judged.filter(({ key }) => marks.get(key)?.changed === true && !changed.has(key)),
      ),
      this.waitingAt(query.head, headCommit, judged),
    ]);
    const stateOf = (document: ModelDocument): AffectedDocumentState => {
      const { key } = document;
      if (document.url !== undefined && document.file === undefined) return "elsewhere";
      const mark = marks.get(key);
      if (waiting.has(key) || mark?.state === "proposed") return "waiting";
      if (mark?.changed === true)
        return changed.has(key) || confirmed.has(key) ? "step-changed" : "not-revised";
      return mark?.state === "approved" ? "ready" : "taken-over";
    };
    const states = new Map<string, AffectedDocumentState>(
      judged.map((document) => [document.key, stateOf(document)]),
    );
    return {
      from,
      fromCommittedAt: compared.fromCommittedAt,
      commit: headCommit,
      documents: documents.map(({ removed, sameText: _, places, reasons, ...document }) => ({
        ...document,
        places: [...places],
        reasons: reasons.map((reason) =>
          reason.reason === "facts"
            ? { reason: reason.reason, changes: reason.changes.map(plain) }
            : reason,
        ),
        state: removed ? null : (states.get(document.document) ?? null),
        proposal: removed ? null : (waiting.get(document.document) ?? null),
      })),
      processes: processes.map(({ testCases, ...process }) => {
        const element = after.model.elements[process.process];
        return {
          ...process,
          reviewStatus:
            (element === undefined ? undefined : processReviewStatus(after.model, element)) ?? null,
          testCases: documentsAt(after.model, testCases).map(({ key, name }) => ({
            document: key,
            name,
            state: states.get(key) as AffectedDocumentState,
          })),
        };
      }),
    };
  }

  /**
   * Which of `documents` an open proposal for the version `ref` changes, with the first such proposal; for a proposal those
   * it changes itself, without a number.
   */
  private async waitingAt(
    ref: string,
    head: string,
    documents: readonly ModelDocument[],
  ): Promise<ReadonlyMap<string, number | null>> {
    const waiting = new Map<string, number | null>();
    if (documents.length === 0) return waiting;
    const { db, models } = this.deps;
    const kind = refKind(ref);
    if (kind === "proposal") {
      const proposal = await loadProposalByRef(db, ref);
      const target = proposal === null ? null : await models.resolve(proposal.targetRef);
      if (target === null) return waiting;
      for (const { here } of await this.proposed(target, head)) {
        if (here !== undefined) waiting.set(here, null);
      }
      return waiting;
    }
    if (kind !== "main" && kind !== "scenario") return waiting;
    const rows = await db
      .select({
        number: proposals.number,
        ref: proposals.ref,
        departments: proposals.departments,
        touchesCatalog: proposals.touchesCatalog,
      })
      .from(proposals)
      .where(
        and(
          eq(proposals.status, "open"),
          eq(proposals.targetRef, ref),
          noPendingInterviewSubmission(),
        ),
      )
      .orderBy(asc(proposals.number));
    // A document lies in its department's folder, or in the catalog: no other proposal is looked at.
    const places = new Set(documents.map(({ department }) => department?.slice("org:".length)));
    const near = rows.filter(
      ({ departments, touchesCatalog }) =>
        (touchesCatalog && places.has(undefined)) || departments.some((id) => places.has(id)),
    );
    if (near.length === 0) return waiting;
    const heads = await (await this.deps.workspace()).resolveAll(
      near.map((row) => `refs/heads/${row.ref}`),
    );
    // One after the other: a list must not take the compile pool from the people working.
    for (const [index, { number }] of near.entries()) {
      const proposed = heads[index];
      if (proposed == null) continue;
      for (const { there } of await this.proposed(head, proposed)) {
        if (there !== undefined && !waiting.has(there)) waiting.set(there, number);
      }
    }
    return waiting;
  }

  /** The documents that merging the proposal's head would change on the target's. */
  private async proposed(target: string, head: string): Promise<readonly ProposedChange[]> {
    const pair = `${target} ${head}`;
    const kept = this.pairs.get(pair);
    if (kept !== undefined) return kept;
    let changes: readonly ProposedChange[];
    try {
      changes = await this.readProposed(target, head);
    } catch (error) {
      // A partial restore: a proposal whose commits are gone changes nothing any more.
      if (error instanceof WorkspaceError && error.code === "not-found") return [];
      throw error;
    }
    this.pairs.set(pair, changes);
    return changes;
  }

  private async readProposed(target: string, head: string): Promise<ProposedChange[]> {
    const { models, approvals } = this.deps;
    const base = await models.mergeBase(target, head);
    if (base === null || base === head) return [];
    const paths = await (await this.deps.workspace()).changedPaths(base, head);
    // Only these two kinds of files say anything about a document.
    if (!paths.some(({ path }) => path.endsWith(".c4v") || isDocumentPath(path))) return [];
    const then = documentsOnly((await models.compiledCommit(base)).model);
    const own = documentsOnly((await models.compiledCommit(head)).model);
    const { added, removed, changed } = diff(then, own);
    if (added.length + removed.length + changed.length === 0) return [];
    const now = documentsOnly((await models.compiledCommit(target)).model);
    const history = await approvals.historyOf(target);
    return history.settle(() =>
      [...added, ...removed, ...changed].flatMap(({ key }): ProposedChange[] => {
        const here = own.elements[key as DocumentKey];
        const names =
          then.elements[key as DocumentKey] === undefined
            ? [key]
            : [...history.laterKeys(key, base)];
        const there = names
          .map((name) => now.elements[name as DocumentKey])
          .find((element) => element !== undefined);
        // The target has the very same by now, or both have it no longer.
        if (here === undefined && there === undefined) return [];
        if (here !== undefined && there !== undefined && isSame(here, there)) return [];
        return [{ there: there?.key, here: here?.key }];
      }),
    );
  }
}

/** The model with its documents alone. */
const documentsOnly = (model: CompanyModel): CompanyModel =>
  modelOf(elementsOfKind(model, "document"));

const modelOf = (documents: readonly ModelDocument[]): CompanyModel => ({
  elements: Object.fromEntries(
    documents.map((document) => [document.key, document]),
  ) as unknown as CompanyModel["elements"],
});

function isSame(a: ModelDocument, b: ModelDocument): boolean {
  if (a.key !== b.key) return false;
  return diff(modelOf([a]), modelOf([b])).changed.length === 0;
}

function documentsAt(model: CompanyModel, keys: readonly DocumentKey[]): ModelDocument[] {
  return [...new Set(keys)].flatMap((key) => {
    const element = model.elements[key];
    return element?.kind === "document" ? [element] : [];
  });
}

type Reasons = AffectedDocumentsResponse["documents"][number]["reasons"][number];
type Change = Extract<Reasons, { reason: "facts" }>["changes"][number];

/** A change as the contract has it: its lists are copies, since the model's are read-only. */
function plain(
  change: Extract<
    ReturnType<typeof affectedDocuments>["documents"][number]["reasons"][number],
    { reason: "facts" }
  >["changes"][number],
): Change {
  return {
    ...change,
    parts: change.parts.map((part) => ({
      ...part,
      facts: part.facts.map(({ fact, before, after }) => ({
        fact,
        before: [...before],
        after: [...after],
      })),
    })),
  };
}
