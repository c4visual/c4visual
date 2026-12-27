import { createHash } from "node:crypto";
import type { DocumentChangeOrigin, DocumentChangeOriginsResponse } from "@c4visual/api-contract";
import {
  type DocumentFactKind,
  type DocumentTargetFacts,
  documentChanges,
  documentFacts,
  type ElementKey,
  type ModelDocument,
} from "@c4visual/model";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentChangeOrigins } from "../db/schema.ts";
import { appWrittenCommits } from "../model/app-commits.ts";
import type { ModelService } from "../model/model-service.ts";
import { PROPOSAL_TRAILER } from "../write/trailers.ts";
import type { DocumentApprovals } from "./approvals.ts";
import { isUnreadable, type RefHistory } from "./history.ts";
import { basisOf, type Compiled, type StandingChange } from "./standing.ts";

// Since when a step is not what a text was approved for (#571): the commit that brought each change, looked for in the
// history of the version only when somebody opens the document, and kept. The versions between the approval
// and now are halved until the one is found that first had what is there now, so few are compiled.

/** At most so many versions are compiled for one document. */
export const MAX_ORIGIN_VERSIONS = 20;

export interface ChangeOriginsDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly approvals: DocumentApprovals;
  readonly maxVersions?: number;
}

type Origins = DocumentChangeOriginsResponse["origins"];

/** One change as it is told: of a step that is there no more or anew as a whole, else of one kind of fact. */
interface Item {
  readonly change: StandingChange;
  readonly part: string | undefined;
  readonly state: "changed" | "added" | "gone";
  readonly fact: DocumentFactKind | undefined;
  readonly id: string;
}

export class ChangeOrigins {
  private readonly deps: ChangeOriginsDeps;
  /** The searches running now: a page opened twice looks once. */
  private readonly running = new Map<string, Promise<Origins>>();

  constructor(deps: ChangeOriginsDeps) {
    this.deps = deps;
  }

  /** Since when each change of `document` in the version `head` of `ref` is there. */
  async of(ref: string, head: string, document: ModelDocument): Promise<Origins> {
    const { standing } = await this.deps.approvals.approvalAt(ref, head, document);
    if (standing === undefined || standing.changes.length === 0) return [];
    const items = standing.changes.flatMap(itemsOf);
    const basis = standing.counting.commit;
    const key = [head, basis, ...items.map(({ id }) => id)].join(" ");
    let search = this.running.get(key);
    if (search === undefined) {
      search = this.find(head, document, basis, items).finally(() => this.running.delete(key));
      this.running.set(key, search);
    }
    return search;
  }

  private async find(
    head: string,
    document: ModelDocument,
    basis: string,
    items: readonly Item[],
  ): Promise<Origins> {
    const { db, models, approvals } = this.deps;
    const content = document.content as string;
    const history = await approvals.historyOf(head);
    const kept = await db
      .select()
      .from(documentChangeOrigins)
      .where(
        and(
          eq(documentChangeOrigins.content, content),
          eq(documentChangeOrigins.basis, basis),
          inArray(
            documentChangeOrigins.change,
            items.map(({ id }) => id),
          ),
        ),
      );
    const found = new Map<string, DocumentChangeOrigin | null>();
    for (const { change, head: seen, commit, at, proposal } of kept) {
      // Found on another branch it tells nothing here; what was not found in a shorter history is not in a longer one.
      if (!history.contains(commit ?? seen)) continue;
      if (commit !== null && at !== null) {
        found.set(change, { commit, at: at.toISOString(), proposal });
      } else if (!found.has(change)) found.set(change, null);
    }
    const missing = items.filter(({ id }) => !found.has(id));
    if (missing.length > 0) {
      const { model, stepSequences } = await models().compiledCommit(head);
      const versions = new OldVersions(
        models(),
        history,
        this.deps.maxVersions ?? MAX_ORIGIN_VERSIONS,
      );
      for (const item of missing) {
        const commit = await searchOrigin(versions, { model, stepSequences }, document, item);
        found.set(item.id, commit === undefined ? null : await this.originOf(history, commit));
      }
      await db
        .insert(documentChangeOrigins)
        .values(
          missing.map(({ id }) => {
            const origin = found.get(id) ?? null;
            return {
              content,
              basis,
              change: id,
              head,
              commit: origin?.commit ?? null,
              at: origin === null ? null : new Date(origin.at),
              proposal: origin?.proposal ?? null,
            };
          }),
        )
        .onConflictDoNothing();
    }
    return items.map(({ change, part, fact, id }) => ({
      target: change.target,
      ...(change.step === undefined ? {} : { step: change.step }),
      ...(part === undefined ? {} : { part }),
      ...(fact === undefined ? {} : { fact }),
      origin: found.get(id) ?? null,
    }));
  }

  private async originOf(history: RefHistory, commit: string): Promise<DocumentChangeOrigin> {
    const { db, models } = this.deps;
    const [parent] = history.parentsOf(commit);
    const [at, trailers, own] = await Promise.all([
      models().committedAt(commit),
      models().trailersBetween(parent ?? null, commit, PROPOSAL_TRAILER),
      appWrittenCommits(db, [commit]),
    ]);
    // Only the app's own trailer counts: a pushed one is the client's word (ADR-0021).
    const number = own.has(commit)
      ? Number(trailers.find((one) => one.commit === commit)?.values[0])
      : Number.NaN;
    return {
      commit,
      at: at.toISOString(),
      proposal: Number.isSafeInteger(number) && number > 0 ? number : null,
    };
  }
}

function itemsOf(change: StandingChange): Item[] {
  return change.parts.flatMap(({ step: part, state, facts }) => {
    const item = (fact?: DocumentFactKind, values: unknown = null): Item => ({
      change,
      part,
      state,
      fact,
      id: createHash("sha256")
        .update(
          JSON.stringify([
            change.row.document,
            change.target,
            change.step ?? null,
            part ?? null,
            state,
            fact ?? null,
            values,
          ]),
        )
        .digest("base64url"),
    });
    if (state !== "changed") return [item()];
    return facts.map(({ fact, before, after }) =>
      item(
        fact,
        [before, after].map((list) => list.map(({ key, name }) => key ?? name ?? null)),
      ),
    );
  });
}

/** Older versions of a history, compiled once each and at most so many. */
class OldVersions {
  readonly history: RefHistory;
  private readonly models: ModelService;
  private left: number;
  private readonly read = new Map<number, Promise<Compiled | undefined>>();

  constructor(models: ModelService, history: RefHistory, left: number) {
    this.models = models;
    this.history = history;
    this.left = left;
  }

  /** The version at `index` of the line; `undefined` once enough were read, and for one that cannot be read. */
  async at(index: number): Promise<Compiled | undefined> {
    let version = this.read.get(index);
    if (version === undefined) {
      if (this.left === 0) return undefined;
      this.left -= 1;
      version = this.models
        .compileOld(this.history.line[index] as string)
        .catch((error: unknown) => {
          if (isUnreadable(error)) return undefined;
          throw error;
        });
      this.read.set(index, version);
    }
    return version;
  }
}

/** The commit of the version that first had what is there now, by halving; `undefined` when it cannot be told. */
async function searchOrigin(
  versions: OldVersions,
  now: Compiled,
  document: ModelDocument,
  item: Item,
): Promise<string | undefined> {
  const { history } = versions;
  const { row } = item.change;
  const start = history.oldestWith(row.commit);
  if (start === undefined) return undefined;
  /** Whether the version at `index` already had what is there now. */
  const isAsNow = async (index: number): Promise<boolean | undefined> => {
    const version = await versions.at(index);
    if (version === undefined) return undefined;
    const then = await history.settle(() => factsIn(history, version, item, index));
    if (then === undefined) return item.state === "gone";
    const commit = history.line[index] as string;
    const changes = await history.settle(() =>
      documentChanges(
        now.model,
        now.stepSequences,
        document,
        [then],
        (key) => history.laterKeys(key, commit) as ReadonlySet<ElementKey>,
      ),
    );
    return !changes.some(({ parts }) =>
      parts.some(
        ({ step, state, facts }) =>
          step === item.part &&
          (item.fact === undefined || state !== "changed"
            ? state !== "changed"
            : facts.some(({ fact }) => fact === item.fact)),
      ),
    );
  };
  const first = await isAsNow(start);
  if (first === undefined) return undefined;
  // The text came to this version from another branch, together with what is different here.
  if (first) return history.line[start] === row.commit ? undefined : history.line[start];
  let old = start;
  let young = 0;
  while (old - young > 1) {
    const middle: number = (old + young) >> 1;
    const same = await isAsNow(middle);
    if (same === undefined) return undefined;
    if (same) young = middle;
    else old = middle;
  }
  return history.line[young];
}

/** The facts of the line the change is about in an older version; `undefined` when what it names was not there. */
function factsIn(
  history: RefHistory,
  { model, stepSequences }: Compiled,
  { change: { row } }: Item,
  index: number,
): DocumentTargetFacts | undefined {
  const { target: _, ...line } = basisOf(row);
  for (const target of history.laterKeys(row.target, row.commit, index)) {
    const element = Object.hasOwn(model.elements, target)
      ? model.elements[target as ElementKey]
      : undefined;
    if (element === undefined) continue;
    const [facts] = documentFacts(model, stepSequences, {
      // A process that moved to another department since is still the same one.
      ...(element.kind === "process" ? { department: element.department } : {}),
      describes: [
        { target: element.key as never, ...(line.step === undefined ? {} : { step: line.step }) },
      ],
    });
    if (facts !== undefined) return facts;
  }
  return undefined;
}
