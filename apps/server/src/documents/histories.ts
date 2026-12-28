import { RENAMED_KEY_TRAILER } from "@c4visual/model";
import type { TrailerCommit } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentApprovals } from "../db/schema.ts";
import { appWrittenCommits } from "../model/app-commits.ts";
import { LruCache } from "../model/lru.ts";
import type { ModelService } from "../model/model-service.ts";
import { MOVED_PATH_TRAILER, ORIGIN_TRAILER } from "../write/trailers.ts";
import { isUnreadable } from "./document-walk.ts";
import { type NameStep, RefHistory } from "./history.ts";
import { pushedMergeUpdates } from "./pushed-merges.ts";

// The histories of versions (`history.ts`), read from git and the database and kept for the last heads.

export interface HistoryDependencies {
  readonly models: Pick<ModelService, "commitParents" | "trailersBetween" | "readCompiled">;
  readonly db: Pick<Database, "select" | "selectDistinct">;
}

/** Histories kept for the open pages, one for each head, beside the one of `main`. */
const HISTORIES = 8;

/** Histories kept for work in the background, which goes from head to head: what it needs again right away. */
const BESIDE = 4;

type Reading = Promise<RefHistory>;

export class Histories {
  private readonly deps: () => HistoryDependencies;
  private readonly kept = new LruCache<string, Reading>(HISTORIES);
  private readonly beside = new LruCache<string, Reading>(BESIDE);
  /** The head of `main` with its history, once somebody asked for it: other heads never push it out. */
  private main: { readonly head: string; reading: Reading | undefined } | undefined;

  constructor(deps: () => HistoryDependencies) {
    this.deps = deps;
  }

  /** The history of a version for an open page, kept for `main` and the last heads. */
  at(head: string): Reading {
    return this.known(head) ?? this.keep(head, readHistory(this.deps(), head));
  }

  /** The same for work in the background: what it reads never pushes out what the open pages need. */
  aside(head: string): Reading {
    const known = this.known(head) ?? this.beside.get(head);
    if (known !== undefined) return known;
    const reading = readHistory(this.deps(), head);
    this.beside.set(head, reading);
    reading.catch(() => {
      if (this.beside.get(head) === reading) this.beside.delete(head);
    });
    return reading;
  }

  /**
   * The history of the head an update just moved a ref to, read anew: somebody may have looked at it before the app had noted its
   * own commit with the renames in it.
   */
  afterUpdate(head: string): Reading {
    this.forget(head);
    return this.keep(head, readHistory(this.deps(), head));
  }

  /** `main` stands on `head` now. */
  mainAt(head: string): void {
    if (this.main?.head === head) return;
    const reading = this.kept.get(head);
    this.kept.delete(head);
    const before = this.main;
    this.main = { head, reading };
    if (before?.reading !== undefined) this.kept.set(before.head, before.reading);
  }

  forget(head: string): void {
    this.kept.delete(head);
    this.beside.delete(head);
    if (this.main?.head === head) this.main.reading = undefined;
  }

  /** Reads every history anew, as after a restart. */
  clear(): void {
    for (const cache of [this.kept, this.beside]) cache.clear();
    if (this.main !== undefined) this.main.reading = undefined;
  }

  private known(head: string): Reading | undefined {
    return this.main?.head === head ? this.main.reading : this.kept.get(head);
  }

  private keep(head: string, reading: Reading): Reading {
    if (this.main?.head === head) this.main.reading = reading;
    else this.kept.set(head, reading);
    reading.catch(() => {
      if (this.known(head) === reading) this.forget(head);
    });
    return reading;
  }
}

async function readHistory(deps: HistoryDependencies, head: string): Promise<RefHistory> {
  const [parents, renamed, moved, origins] = await Promise.all([
    deps.models.commitParents(head),
    deps.models.trailersBetween(null, head, RENAMED_KEY_TRAILER),
    deps.models.trailersBetween(null, head, MOVED_PATH_TRAILER),
    deps.models.trailersBetween(null, head, ORIGIN_TRAILER),
  ]);
  // Only the app's own commits (ADR-0021): a pushed trailer is the client's word.
  const own = await appWrittenCommits(deps.db, [
    ...new Set([...renamed, ...moved].map(({ commit }) => commit)),
  ]);
  // The trailer alone tells the app's merges, so they are the same after a restore without the database: it
  // decides which side of a merge is shown as the ref's own, and nothing else.
  const app = new Set(origins.map(({ commit }) => commit));
  const outside = [...parents].some(([commit, before]) => before.length > 1 && !app.has(commit));
  const [recorded, updates] = outside
    ? await Promise.all([recordedCommits(deps.db), pushedMergeUpdates(deps.db)])
    : [[], []];
  return RefHistory.of(head, {
    parents,
    renames: stepsOf(renamed, own),
    moves: stepsOf(moved, own),
    own: app,
    recorded,
    updates,
    elements: async (commit) => {
      try {
        const { elements } = (await deps.models.readCompiled(commit)).result.model;
        return { has: (key) => Object.hasOwn(elements, key) };
      } catch (error) {
        if (isUnreadable(error)) return { has: () => true };
        throw error;
      }
    },
  });
}

/** A `<from> -> <to>` trailer value. */
const ARROW_VALUE = /^(\S.*?) -> (\S.*)$/;

/** What the commits of `own` renamed or moved, by their trailers. */
function stepsOf(
  trailers: readonly TrailerCommit[],
  own: { has(commit: string): boolean },
): NameStep[] {
  return trailers
    .filter(({ commit }) => own.has(commit))
    .map(({ commit, values }) => ({
      commit,
      later: new Map(
        values.flatMap((value) => {
          const match = ARROW_VALUE.exec(value);
          return match === null ? [] : [[match[1] as string, match[2] as string] as const];
        }),
      ),
    }));
}

/** The commits a write was recorded for. */
async function recordedCommits(db: HistoryDependencies["db"]): Promise<string[]> {
  const rows = await db
    .selectDistinct({ commit: documentApprovals.commit })
    .from(documentApprovals)
    .where(eq(documentApprovals.fromCommit, false));
  return rows.map(({ commit }) => commit);
}
