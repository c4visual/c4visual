import { createHash } from "node:crypto";
import type { DocumentChangeOrigin, DocumentChangeOriginsResponse } from "@c4visual/api-contract";
import {
  type DocumentFactKind,
  type DocumentTargetFacts,
  documentChanges,
  documentFacts,
  type ElementKey,
  elementsOfKind,
  type ModelDocument,
  type ModelElement,
} from "@c4visual/model";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentChangeOrigins } from "../db/schema.ts";
import { appWrittenCommits } from "../model/app-commits.ts";
import { LruCache } from "../model/lru.ts";
import type { ModelService } from "../model/model-service.ts";
import { PROPOSAL_TRAILER } from "../write/trailers.ts";
import type { DocumentApprovals } from "./approvals.ts";
import { commitsTouching, isUnreadable } from "./document-walk.ts";
import type { RefHistory } from "./history.ts";
import { asPresent, type Compiled, type StandingChange } from "./standing.ts";

// Since when a step is not what a text was approved for (#571): the commit that brought what is there now, looked for only
// when somebody opens the document, and kept. The search goes back from the version that is open over the commits that touched the
// files of the step, so of a change that went away and came back it finds the last one.

/** At most so many older versions are looked at for one document; past that the page says „since the approval“. */
export const MAX_ORIGIN_VERSIONS = 20;

/** Commits that touched the files of a step, read from git at once: more than are ever looked at. */
const CANDIDATES = 200;

/** Older versions whose facts stay in memory: the documents of one changed system ask for the same ones. */
const VERSIONS = 40;

export interface ChangeOriginsDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly approvals: DocumentApprovals;
}

type Origins = DocumentChangeOriginsResponse["origins"];
type KeptRow = typeof documentChangeOrigins.$inferSelect;

/** One change as it is told: of a step that is there no more or anew as a whole, else of one kind of fact. */
interface Item {
  readonly change: StandingChange;
  readonly part: string | undefined;
  readonly fact: DocumentFactKind | undefined;
  readonly id: string;
}

/** What an older version says about everything a document can describe. */
interface OldVersion {
  readonly described: ReadonlyMap<string, { facts: DocumentTargetFacts; files: readonly string[] }>;
  /** Its files with a syntax error: what they lack may just not be readable. */
  readonly broken: ReadonlySet<string>;
}

export class ChangeOrigins {
  private readonly deps: ChangeOriginsDeps;
  /** The searches running now: a page opened twice looks once. */
  private readonly running = new Map<string, Promise<Origins>>();
  private readonly versions = new LruCache<string, Promise<OldVersion | undefined>>(VERSIONS);

  constructor(deps: ChangeOriginsDeps) {
    this.deps = deps;
  }

  /** Since when each change of `document` in the version `head` of `ref` is there. */
  async of(ref: string, head: string, document: ModelDocument): Promise<Origins> {
    const { approvals } = this.deps;
    const { standing } = await approvals.approvalAt(ref, head, document);
    if (standing === undefined || standing.changes.length === 0) return [];
    const { changes, counting } = standing;
    const key = [ref, head, counting.commit, ...changes.flatMap(itemsOf).map(({ id }) => id)].join(
      " ",
    );
    let search = this.running.get(key);
    if (search === undefined) {
      search = this.find(ref, head, document, counting.commit, changes).finally(() =>
        this.running.delete(key),
      );
      this.running.set(key, search);
    }
    return search;
  }

  private async find(
    ref: string,
    head: string,
    document: ModelDocument,
    basis: string,
    changes: readonly StandingChange[],
  ): Promise<Origins> {
    const { db, models, approvals } = this.deps;
    const content = document.content as string;
    const history = await approvals.historyOf(head);
    const ids = changes.flatMap(itemsOf).map(({ id }) => id);
    const rows = await db
      .select()
      .from(documentChangeOrigins)
      .where(
        and(
          eq(documentChangeOrigins.content, content),
          eq(documentChangeOrigins.basis, basis),
          inArray(documentChangeOrigins.change, ids),
        ),
      );
    const now = await models().compiledCommit(head);
    const base = await approvals.baseOf(ref, head);
    const fresh: (typeof documentChangeOrigins.$inferInsert)[] = [];
    const found = new Map<string, DocumentChangeOrigin | null>();
    const looked = new Set<number>();
    for (const change of changes) {
      const items = itemsOf(change);
      const before = looked.size;
      const answers = await this.search(history, now, document, change, items, rows, base, looked);
      for (const { id } of items) {
        const answer = answers.get(id);
        const origin =
          answer === undefined || answer === null
            ? null
            : "kept" in answer
              ? originIn(answer.kept)
              : await this.originOf(history, answer.commit);
        found.set(id, origin);
        if (answer !== null && answer !== undefined && "kept" in answer) continue;
        // Not found because other changes were looked for first: it may be found the next time.
        if (origin === null && before > 0) continue;
        fresh.push({
          content,
          basis,
          change: id,
          head,
          commit: origin?.commit ?? null,
          at: origin === null ? null : new Date(origin.at),
          proposal: origin?.proposal ?? null,
        });
      }
    }
    if (fresh.length > 0) {
      await db.insert(documentChangeOrigins).values(fresh).onConflictDoNothing();
    }
    return changes.flatMap((change) =>
      itemsOf(change).map(({ part, fact, id }) => ({
        target: change.target,
        ...(change.step === undefined ? {} : { step: change.step }),
        ...(part === undefined ? {} : { part }),
        ...(fact === undefined ? {} : { fact }),
        origin: found.get(id) ?? null,
      })),
    );
  }

  /**
   * For each of the `items` of one line the commit that brought it, a kept answer that holds here, or `null`. `looked`
   * collects the versions of the line that were looked at, for the bound over all changes.
   */
  private async search(
    history: RefHistory,
    now: Compiled,
    document: ModelDocument,
    change: StandingChange,
    items: readonly Item[],
    rows: readonly KeptRow[],
    base: string | null,
    looked: Set<number>,
  ): Promise<Map<string, { commit: string } | { kept: KeptRow } | null>> {
    const answers = new Map<string, { commit: string } | { kept: KeptRow } | null>();
    const { row } = change;
    // The oldest version that has the word; in a proposal whose target got it later, where the two left each other.
    const start =
      history.oldestWith(row.commit) ?? (base === null ? undefined : history.indexOf(base));
    if (start === undefined) return answers;
    const at = async (index: number): Promise<OldVersion | undefined> => {
      if (!looked.has(index) && looked.size >= MAX_ORIGIN_VERSIONS) throw new EnoughVersions();
      looked.add(index);
      return this.versionAt(history.line[index] as string);
    };
    /** Whether the version at `index` had what is there now; `undefined` for one that cannot be read. */
    const differences = async (index: number) => {
      const version = await at(index);
      if (version === undefined) return undefined;
      return history.settle(() => {
        const then = describedAt(history, version, change, index);
        if (files.some((file) => version.broken.has(file))) return undefined;
        const commit = history.line[index] as string;
        const names = asPresent(history, now.model);
        const changed =
          then === undefined
            ? undefined
            : documentChanges(
                now.model,
                now.stepSequences,
                document,
                [{ ...then.facts, ...(change.step === undefined ? {} : { step: change.step }) }],
                (key) => names.laterKeys(key, commit) as ReadonlySet<ElementKey>,
              );
        return new Set(
          items
            .filter(({ part, fact }) =>
              changed === undefined
                ? // What it names was not there: as now only when it is gone now.
                  !change.gone
                : changed.some(({ parts }) =>
                    parts.some(
                      (one) =>
                        one.step === part &&
                        (one.state !== "changed" || one.facts.some((other) => other.fact === fact)),
                    ),
                  ),
            )
            .map(({ id }) => id),
        );
      });
    };
    let files: readonly string[] = [];
    /** Items still looked for, each with the oldest version known to be as now. */
    const open = new Map(items.map(({ id }) => [id, 0]));
    const settleKept = (index: number) => {
      for (const id of [...open.keys()]) {
        const kept = rows.find((one) => {
          const place = one.change === id ? history.indexOf(one.head) : undefined;
          return place !== undefined && place <= index;
        });
        if (kept === undefined) continue;
        answers.set(id, { kept });
        open.delete(id);
      }
    };
    try {
      settleKept(0);
      if (open.size === 0) return answers;
      const present = filesOf(now, change.target);
      const first = present.length > 0 ? undefined : await at(start);
      const then =
        first === undefined
          ? undefined
          : await history.settle(() => describedAt(history, first, change, start));
      files = present.length > 0 ? present : (then?.files ?? []);
      const paths = [
        ...new Set(
          files.flatMap((file) => [
            file,
            ...history.earlierPaths(file, history.line[start] as string),
          ]),
        ),
      ];
      const touching = await commitsTouching(this.deps.models(), history, 0, paths, CANDIDATES);
      const candidates = touching.filter((index) => index < start);
      for (const index of candidates) {
        // Everything newer was as now, down to a version that was asked about before.
        settleKept(index);
        if (open.size === 0) return answers;
        const different = await differences(index + 1);
        if (different === undefined) continue;
        for (const [id, young] of [...open]) {
          if (!different.has(id)) {
            open.set(id, index + 1);
            continue;
          }
          answers.set(id, {
            commit: history.line[await this.between(young, index + 1, id, differences)] as string,
          });
          open.delete(id);
        }
        if (open.size === 0) return answers;
      }
      // As now since the text came here: with a merge from another branch, that is what brought both together.
      if (touching.length < CANDIDATES && history.line[start] !== row.commit) {
        for (const id of open.keys()) answers.set(id, { commit: history.line[start] as string });
      }
    } catch (error) {
      if (!(error instanceof EnoughVersions)) throw error;
    }
    return answers;
  }

  /** The oldest version as now between `young`, which is, and `old`, which is not: mostly the one right after. */
  private async between(
    young: number,
    old: number,
    id: string,
    differences: (index: number) => Promise<ReadonlySet<string> | undefined>,
  ): Promise<number> {
    let [yes, no] = [young, old];
    // A commit that touched none of the files known (a move nobody recorded) can lie in between.
    let next = no - 1;
    while (no - yes > 1) {
      const different = await differences(next);
      if (different === undefined || different.has(id)) no = next;
      else yes = next;
      next = (yes + no) >> 1;
    }
    return yes;
  }

  private versionAt(commit: string): Promise<OldVersion | undefined> {
    let version = this.versions.get(commit);
    if (version === undefined) {
      version = this.readVersion(commit);
      this.versions.set(commit, version);
      const mine = version;
      version.catch(() => {
        if (this.versions.get(commit) === mine) this.versions.delete(commit);
      });
    }
    return version;
  }

  private async readVersion(commit: string): Promise<OldVersion | undefined> {
    try {
      const compiled = await this.deps.models().compileOld(commit);
      const { model, stepSequences, diagnostics } = compiled;
      const described = new Map<string, { facts: DocumentTargetFacts; files: readonly string[] }>();
      for (const kind of ["process", "system", "module", "interface"] as const) {
        for (const element of elementsOfKind(model, kind) as readonly ModelElement[]) {
          const [facts] = documentFacts(model, stepSequences, {
            ...(element.kind === "process" ? { department: element.department } : {}),
            describes: [{ target: element.key as never }],
          });
          if (facts === undefined) continue;
          described.set(element.key, { facts, files: filesOf(compiled, element.key) });
        }
      }
      return {
        described,
        broken: new Set(
          diagnostics.flatMap(({ code, source }) =>
            code.startsWith("C4V-SYN-") && source !== undefined ? [source.file] : [],
          ),
        ),
      };
    } catch (error) {
      if (isUnreadable(error)) return undefined;
      throw error;
    }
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

/** {@link MAX_ORIGIN_VERSIONS} were looked at. */
class EnoughVersions extends Error {}

const originIn = ({ commit, at, proposal }: KeptRow): DocumentChangeOrigin | null =>
  commit === null || at === null ? null : { commit, at: at.toISOString(), proposal };

function itemsOf(change: StandingChange): Item[] {
  return change.parts.flatMap(({ step: part, state, facts }) => {
    const item = (fact?: DocumentFactKind, values: unknown = null): Item => ({
      change,
      part,
      fact,
      id: createHash("sha256")
        .update(
          JSON.stringify([
            change.row.document,
            // The day a line was attached starts its comparison, so it is part of what is asked.
            change.row.commit,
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

/** The files that say what a document rests on: of a process its declaration and its diagram. */
function filesOf({ model }: Pick<Compiled, "model">, key: string): string[] {
  const element = Object.hasOwn(model.elements, key)
    ? (model.elements as Readonly<Record<string, ModelElement>>)[key]
    : undefined;
  if (element === undefined) return [];
  const parent =
    element.kind === "module" && element.parent !== undefined
      ? filesOf({ model }, element.parent)
      : [];
  return [
    ...new Set([
      element.provenance.file,
      ...(element.kind === "process" && element.bpmnFile !== undefined ? [element.bpmnFile] : []),
      ...parent,
    ]),
  ];
}

/** What a changed line names, as it was in the version at `index`, with only the step it names. */
function describedAt(
  history: RefHistory,
  { described }: OldVersion,
  { target, step, gone, row }: StandingChange,
  index: number,
): { facts: DocumentTargetFacts; files: readonly string[] } | undefined {
  const names = history.contains(row.commit, index)
    ? history.laterKeys(row.target, row.commit, index)
    : gone
      ? [row.target]
      : history.earlierKeys(target, history.line[index] as string).map(({ name }) => name);
  for (const name of names) {
    const found = described.get(name);
    if (found === undefined) continue;
    const { facts, files } = found;
    return step === undefined
      ? found
      : { facts: { ...facts, parts: facts.parts.filter((part) => part.step === step) }, files };
  }
  return undefined;
}
