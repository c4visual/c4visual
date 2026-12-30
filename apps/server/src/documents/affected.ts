import {
  type AffectedDocumentState,
  type AffectedDocumentsResponse,
  type CompareQuery,
  refKind,
} from "@c4visual/api-contract";
import {
  type AffectedDocumentsOptions,
  affectedDocuments,
  type ChangedElement,
  type CompanyModel,
  type DocumentKey,
  diff,
  isDocumentPath,
  type ModelDocument,
  processReviewStatus,
  type RenamedKeys,
} from "@c4visual/model";
import { type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { proposals } from "../db/schema.ts";
import {
  type CompareDependencies,
  type ComparedRefs,
  comparedRefs,
  renamesSince,
} from "../model/compare.ts";
import { documentUpdates } from "../model/document-updates.ts";
import { LruCache, remembered } from "../model/lru.ts";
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
  /** What of it differs; `undefined` for one that is new or gone, which differs as a whole. */
  readonly fields: ReadonlySet<string> | undefined;
}

/** What a proposal changed in documents since it left its target. */
interface OwnChange {
  /** What the document was called there; `undefined` for a new one. */
  readonly before: DocumentKey | undefined;
  /** As the proposal has it; `undefined` for one it removes. */
  readonly after: ModelDocument | undefined;
}

interface OwnChanges {
  readonly documents: readonly OwnChange[];
  /** What the proposal renamed. */
  readonly renamedKeys: RenamedKeys;
}

const NO_CHANGES: OwnChanges = { documents: [], renamedKeys: {} };

/** Proposals whose changed documents are kept in memory: they depend on where it left its target and on its head only. */
const PROPOSALS = 500;

/** Pairs of a scenario's and `main`'s head whose updates are kept in memory. */
const UPDATES = 50;

export class AffectedDocumentsService {
  private readonly deps: AffectedDocumentsDeps;
  private readonly own = new LruCache<string, Promise<OwnChanges>>(PROPOSALS);
  private readonly updates = new LruCache<string, Promise<ReadonlySet<string>>>(UPDATES);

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
    const base = query.mode === "fork" ? await this.baseOf(query, compared) : undefined;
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
      // Missing or unreadable: somebody has to write it.
      if (document.content === undefined) return "not-revised";
      if (mark?.changed === true)
        return changed.has(key) || confirmed.has(key) ? "step-changed" : "not-revised";
      return mark?.state === "approved" ? "ready" : "taken-over";
    };
    const states = new Map<string, AffectedDocumentState>(
      judged.map((document) => [document.key, stateOf(document)]),
    );
    /** What a state leaves open. The page says the first of the two, and names nobody's approval, so the other one is for programs (#912). */
    const marksOf = (key: DocumentKey) => {
      const { unsure, demo } = marks.get(key) ?? {};
      return { ...(unsure === true ? { unsure } : {}), ...(demo === true ? { demo } : {}) };
    };
    const unsure = judged.filter(({ key }) => marks.get(key)?.unsure === true).length;
    return {
      ...(unsure > 0 ? { unsure } : {}),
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
        ...(removed ? {} : marksOf(document.document)),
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
            ...marksOf(key),
          })),
        };
      }),
    };
  }

  /** The base as it is now, for the texts it changed as well: since the branch point, or before the last update from it. */
  private async baseOf(
    query: CompareQuery,
    { from, fromSide, baseCommit, headCommit }: ComparedRefs,
  ): Promise<NonNullable<AffectedDocumentsOptions["base"]>> {
    const { models, compare } = this.deps;
    const bothChanged =
      refKind(query.head) === "scenario" ? await this.updated(headCommit, baseCommit) : undefined;
    const then = fromSide.result.model;
    if (baseCommit === from) return { model: then, ...(bothChanged && { bothChanged }) };
    const { model } = await models.compiledCommit(baseCommit);
    const renamedKeys = await renamesSince(
      compare,
      { commit: from, model: then },
      { commit: baseCommit, model },
    );
    return { model, renamedKeys, ...(bothChanged && { bothChanged }) };
  }

  /**
   * The files of the texts that both sides had changed when the scenario was updated and that did not get the source's
   * (`documentUpdates`): what the source says is not in the scenario.
   */
  private updated(scenario: string, source: string): Promise<ReadonlySet<string>> {
    return remembered(this.updates, `${scenario} ${source}`, async () => {
      const found = await documentUpdates(await this.deps.workspace(), { scenario, source });
      // The newest update of a text counts.
      const newest = new Map<string, string>();
      for (const { path, taken } of found) if (!newest.has(path)) newest.set(path, taken);
      return new Set([...newest].filter(([, taken]) => taken !== "source").map(([path]) => path));
    });
  }

  /**
   * Which of `documents` an open proposal for the version `ref` changes, with the first such proposal; for a proposal those
   * it changes itself, without a number. What a proposal made from a scenario has from there was let in there, and what an update
   * brought from its target is the target's: only what is as in neither of the two is its own.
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
      if (proposal === null || target === null) return waiting;
      const { sourceHead } = proposal;
      const own =
        sourceHead === null
          ? undefined
          : new Map((await this.proposed(sourceHead, head)).map((change) => [change.here, change]));
      for (const change of await this.proposed(target, head)) {
        const { here } = change;
        if (here === undefined) continue;
        if (own === undefined || differAlike(change, own.get(here))) waiting.set(here, null);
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
    const { models, approvals } = this.deps;
    try {
      const base = await models.mergeBase(target, head);
      if (base === null || base === head) return [];
      const { documents, renamedKeys } = await remembered(this.own, `${base} ${head}`, () =>
        this.ownChanges(base, head),
      );
      if (documents.length === 0) return [];
      const { elements } = (await models.compiledCommit(target)).model;
      const history = await approvals.historyOf(target);
      return await history.settle(() =>
        documents.flatMap(({ before, after }): ProposedChange[] => {
          const names =
            before === undefined ? [after?.key as string] : [...history.laterKeys(before, base)];
          const there = names
            .map((name) => elements[name as DocumentKey])
            .find((element) => element?.kind === "document");
          // The target has the very same by now, or both have it no longer.
          if (after === undefined && there === undefined) return [];
          const fields =
            after === undefined || there === undefined
              ? undefined
              : differences(there, after, renamedKeys);
          if (fields?.size === 0) return [];
          return [{ there: there?.key, here: after?.key, fields }];
        }),
      );
    } catch (error) {
      // A partial restore: a proposal whose commits are gone changes nothing any more.
      if (error instanceof WorkspaceError && error.code === "not-found") return [];
      throw error;
    }
  }

  private async ownChanges(base: string, head: string): Promise<OwnChanges> {
    const { models, compare } = this.deps;
    const paths = await (await this.deps.workspace()).changedPaths(base, head);
    // Only these two kinds of files say anything about a document.
    if (!paths.some(({ path }) => path.endsWith(".c4v") || isDocumentPath(path))) return NO_CHANGES;
    // Every open proposal is looked at: none of these models may push out those of the open pages.
    const then = (await models.compiledAside(base)).model;
    const own = (await models.compiledAside(head)).model;
    const renamedKeys = await renamesSince(
      compare,
      { commit: base, model: then },
      { commit: head, model: own },
    );
    const former = new Map(Object.entries(renamedKeys).map(([from, to]) => [to as string, from]));
    const { added, removed, changed } = diff(then, own, { renamedKeys });
    const about = ({ kind }: { readonly kind: string }) => kind === "document";
    const now = ({ key }: { readonly key: string }) => own.elements[key as DocumentKey];
    return {
      renamedKeys,
      documents: [
        ...added.filter(about).map((entry) => ({ before: undefined, after: now(entry) })),
        ...removed
          .filter(about)
          .map(({ key }) => ({ before: key as DocumentKey, after: undefined })),
        ...changed
          .filter((entry) => about(entry) && said(entry.fields).length > 0)
          .map((entry) => ({
            before: (former.get(entry.key) ?? entry.key) as DocumentKey,
            after: now(entry),
          })),
      ],
    };
  }
}

/** What differs but for the document's key and the place of its file: nobody has to approve those. */
const said = (fields: ChangedElement["fields"]): string[] =>
  fields.flatMap(({ path: [field] }) => (field === "key" || field === "file" ? [] : [`${field}`]));

/** Whether two changes to one document have something in common; a document that is new or gone differs in everything. */
function differAlike(change: ProposedChange, other: ProposedChange | undefined): boolean {
  if (other === undefined) return false;
  const { fields } = other;
  if (fields === undefined || change.fields === undefined) return true;
  return [...change.fields].some((field) => fields.has(field));
}

const modelOf = (documents: readonly ModelDocument[]): CompanyModel => ({
  elements: Object.fromEntries(
    documents.map((document) => [document.key, document]),
  ) as unknown as CompanyModel["elements"],
});

/** What `here` says otherwise than `there`, with what the proposal renamed under its new name. */
function differences(
  there: ModelDocument,
  here: ModelDocument,
  renamedKeys: RenamedKeys,
): ReadonlySet<string> {
  const followed = new Map(Object.entries(renamedKeys));
  const renamed: ModelDocument = {
    ...there,
    id: here.id,
    key: here.key,
    describes: there.describes.map((line) => ({
      ...line,
      target: (followed.get(line.target) ?? line.target) as typeof line.target,
    })),
  };
  const { changed } = diff(modelOf([renamed]), modelOf([here]));
  return new Set(changed.flatMap(({ fields }) => said(fields)));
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
