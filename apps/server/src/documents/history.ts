import { createHash } from "node:crypto";
import {
  type CompanyModel,
  contentIdOf,
  type ElementKey,
  elementsOfKind,
  MAX_DOCUMENT_BYTES,
  RENAMED_KEY_TRAILER,
} from "@c4visual/model";
import {
  type PathCommit,
  type TrailerCommit,
  WORKSPACE_CONFIG_FILE,
  WorkspaceError,
} from "@c4visual/workspace";
import { and, eq, like, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { auditEvents, documentApprovals } from "../db/schema.ts";
import { appWrittenCommits } from "../model/app-commits.ts";
import type { ModelService } from "../model/model-service.ts";
import { MOVED_PATH_TRAILER, ORIGIN_TRAILER } from "../write/trailers.ts";

// The history of a document's text (ADR-0049 §7, #558), read from git alone: which commit a version contains,
// what the app renamed or moved between two commits, and the commits that changed a document.

/** The parts of `ModelService` a history is read with. */
export type HistoryModels = Pick<
  ModelService,
  | "commitParents"
  | "trailersBetween"
  | "commitsChanging"
  | "commitsChangingAlong"
  | "mergeBase"
  | "readFile"
  | "readFileVersions"
  | "compileUncached"
  | "readCompiled"
>;

export interface HistoryDependencies {
  readonly models: HistoryModels;
  readonly db: Pick<Database, "select" | "selectDistinct">;
}

/** A commit of the app that renamed keys or moved files: the later name by the earlier one. */
interface Step {
  readonly commit: string;
  readonly later: ReadonlyMap<string, string>;
}

/** The steps of one kind, oldest first. */
class Steps {
  readonly all: readonly Step[];
  /** The steps that name something, as what it was or as what it became. */
  private readonly byName = new Map<string, Step[]>();

  constructor(trailers: readonly TrailerCommit[], own: { has(commit: string): boolean }) {
    this.all = trailers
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
    for (const step of this.all) {
      for (const [from, to] of step.later) {
        for (const name of new Set([from, to])) {
          const steps = this.byName.get(name);
          if (steps === undefined) this.byName.set(name, [step]);
          else steps.push(step);
        }
      }
    }
  }

  naming(name: string): readonly Step[] {
    return this.byName.get(name) ?? [];
  }
}

/** A `<from> -> <to>` trailer value. */
const ARROW_VALUE = /^(\S.*?) -> (\S.*)$/;

/** Every commit a head contains, and what the app renamed and moved in them. */
class Graph {
  readonly parents: ReadonlyMap<string, readonly string[]>;
  readonly keys: Steps;
  readonly paths: Steps;
  /** Where the ref stood before the update that brought each commit in, as far as the audit log says. */
  private readonly stoodOn = new Map<string, string>();
  /** The app's own commits and those a write was recorded for, one bit for each commit's number. */
  private readonly versions: Uint8Array;
  /** The app's merges: their first parent is the ref they were merged into. */
  private readonly ownMerges: ReadonlySet<string>;
  private readonly before = new Map<string, LineParent>();
  /** The histories of single commits of it, by their head. */
  readonly views = new Map<string, RefHistory>();
  private readonly numbers = new Map<string, number>();
  private readonly order: readonly string[];
  private readonly bases = new Map<string, string | undefined>();
  /** The elements of the versions two branches left from, as far as they were read. */
  private readonly elements = new Map<string, { has(key: string): boolean }>();
  private readonly read: (commit: string) => Promise<{ has(key: string): boolean }>;
  private asked = new Set<string>();
  private prepared = false;
  /** What a commit contains, one bit for each commit's number. */
  private readonly contained = new Map<string, Uint8Array>();

  constructor(
    parents: ReadonlyMap<string, readonly string[]>,
    keys: Steps,
    paths: Steps,
    own: ReadonlySet<string>,
    recorded: readonly string[],
    updates: readonly RefMove[],
    read: (commit: string) => Promise<{ has(key: string): boolean }>,
  ) {
    this.parents = parents;
    this.keys = keys;
    this.paths = paths;
    this.ownMerges = own;
    this.read = read;
    this.order = [...parents.keys()];
    for (const commit of parents.keys()) this.numbers.set(commit, this.numbers.size);
    this.versions = new Uint8Array((this.numbers.size >> 3) + 1);
    for (const commit of [...own, ...recorded]) {
      const number = this.numbers.get(commit);
      if (number !== undefined) setBit(this.versions, number);
    }
    const seen = new Set<string>();
    for (const { from, to } of updates) {
      const open = [to];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        const before = parents.get(at);
        if (before === undefined || seen.has(at)) continue;
        seen.add(at);
        if (from !== null) this.stoodOn.set(at, from);
        open.push(...before);
      }
    }
  }

  /**
   * The version before `commit` on a ref: its first parent, but for a merge made outside the app the side on which the
   * ref stood before (a `git pull` that was pushed has it as the second parent). Without the audit log the
   * only side with versions of a ref; `open` when nothing tells, as in a repository adopted from elsewhere.
   */
  lineParent(commit: string): LineParent {
    let found = this.before.get(commit);
    if (found === undefined) {
      const [first, ...others] = this.parents.get(commit) ?? [];
      found = { parent: first, open: false };
      if (first !== undefined && others.length > 0 && !this.ownMerges.has(commit)) {
        found = this.sideOf(commit, first, others);
      }
      this.before.set(commit, found);
    }
    return found;
  }

  private sideOf(commit: string, first: string, others: readonly string[]): LineParent {
    const stood = this.stoodOn.get(commit);
    const known =
      stood === undefined
        ? undefined
        : [first, ...others].find((side) => this.reaches(side, stood));
    if (known !== undefined) return { parent: known, open: false };
    const here = others.some((other) => this.hasVersions(first, other));
    const there = others.filter((other) => this.hasVersions(other, first));
    if (here && there.length === 0) return { parent: first, open: false };
    // With nothing of its own the first parent is what the branch was merged into (`--no-ff`).
    const [only] = there;
    if (!here && only !== undefined && !this.reaches(only, first)) {
      return { parent: only, open: false };
    }
    return { parent: first, open: true };
  }

  /** Whether `side` contains a version of a ref that `other` does not. */
  private hasVersions(side: string, other: string): boolean {
    if (!this.prepared) {
      // The oldest first: each set is then made of the ones before.
      this.prepared = true;
      for (const commit of this.order.toReversed()) {
        const parents = this.parents.get(commit) ?? [];
        if (parents.length > 1 && !this.ownMerges.has(commit)) {
          for (const parent of parents) this.contentsOf(parent);
        }
      }
    }
    const [mine, theirs] = [this.contentsOf(side), this.contentsOf(other)];
    return this.versions.some(
      (bits, at) => (bits & (mine[at] as number) & ~(theirs[at] as number)) !== 0,
    );
  }

  /** The newest commit two commits both contain. */
  base(a: string, b: string): string | undefined {
    const pair = `${a} ${b}`;
    if (!this.bases.has(pair)) {
      const both = this.order.find((commit) => this.reaches(a, commit) && this.reaches(b, commit));
      this.bases.set(pair, both);
    }
    return this.bases.get(pair);
  }

  /** Whether the version `commit` has an element `key`; yes as long as {@link settle} has not read it. */
  existed(commit: string, key: string): boolean {
    const elements = this.elements.get(commit);
    if (elements === undefined) this.asked.add(commit);
    return elements?.has(key) ?? true;
  }

  /** The result of `work` once every version it asked for with {@link existed} is read. */
  async settle<T>(work: () => T): Promise<T> {
    for (;;) {
      this.asked = new Set();
      const result = work();
      const { asked } = this;
      if (asked.size === 0) return result;
      for (const commit of asked) this.elements.set(commit, await this.read(commit));
    }
  }

  /** Whether `commit` is, or contains, `other`. */
  reaches(commit: string, other: string): boolean {
    const wanted = this.numbers.get(other);
    return wanted !== undefined && hasBit(this.contentsOf(commit), wanted);
  }

  private contentsOf(commit: string): Uint8Array {
    let bits = this.contained.get(commit);
    if (bits === undefined) {
      bits = new Uint8Array((this.numbers.size >> 3) + 1);
      const open = [commit];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        const number = this.numbers.get(at);
        if (number === undefined || hasBit(bits, number)) continue;
        const known = this.contained.get(at);
        if (known !== undefined) {
          for (const [index, byte] of known.entries()) bits[index] = (bits[index] as number) | byte;
          continue;
        }
        setBit(bits, number);
        open.push(...(this.parents.get(at) ?? []));
      }
      this.contained.set(commit, bits);
    }
    return bits;
  }
}

interface LineParent {
  readonly parent: string | undefined;
  readonly open: boolean;
}

const setBit = (bits: Uint8Array, number: number) => {
  bits[number >> 3] = (bits[number >> 3] as number) | (1 << (number & 7));
};

const hasBit = (bits: Uint8Array, number: number) =>
  ((bits[number >> 3] as number) & (1 << (number & 7))) !== 0;

/**
 * A commit with everything it contains. `line` is its own line of commits, itself first, each followed by the
 * version before ({@link Graph.lineParent}): the versions a ref had. A place on it is told by its index, so a larger one is older.
 */
export class RefHistory {
  readonly head: string;
  readonly line: readonly string[];
  /** The largest index whose version contains each commit. */
  private readonly since = new Map<string, number>();
  private readonly graph: Graph;
  private lastTurn: number | undefined;

  private constructor(head: string, graph: Graph) {
    this.head = head;
    this.graph = graph;
    const line: string[] = [];
    for (let at: string | undefined = head; at !== undefined; at = graph.lineParent(at).parent) {
      line.push(at);
    }
    this.line = line;
    // The oldest version first, so each commit is met at the first version that contains it.
    for (let index = line.length - 1; index >= 0; index--) {
      const open = [line[index] as string];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        if (this.since.has(at)) continue;
        this.since.set(at, index);
        open.push(...(graph.parents.get(at) ?? []));
      }
    }
  }

  /** `update`: the one that just moved a ref to `head`, which the audit log does not have yet. */
  static async read(
    deps: HistoryDependencies,
    head: string,
    update?: RefMove,
  ): Promise<RefHistory> {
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
    const { recorded, updates } = outside
      ? await refVersions(deps.db)
      : { recorded: [], updates: [] };
    return new RefHistory(
      head,
      new Graph(
        parents,
        new Steps(renamed, own),
        new Steps(moved, own),
        app,
        recorded,
        [...updates, ...(update === undefined ? [] : [update])],
        async (at) => {
          try {
            const { elements } = (await deps.models.readCompiled(at)).result.model;
            return { has: (key) => Object.hasOwn(elements, key) };
          } catch (error) {
            if (isUnreadable(error)) return { has: () => true };
            throw error;
          }
        },
      ),
    );
  }

  /** The history of a commit this one contains. */
  at(commit: string): RefHistory {
    if (commit === this.head) return this;
    let view = this.graph.views.get(commit);
    if (view === undefined) {
      view = new RefHistory(commit, this.graph);
      this.graph.views.set(commit, view);
    }
    return view;
  }

  /** Whether the version at `index` contains `commit`. */
  contains(commit: string, index = 0): boolean {
    return (this.since.get(commit) ?? -1) >= index;
  }

  /** The index of the oldest version that contains `commit`, or `undefined`. */
  oldestWith(commit: string): number | undefined {
    return this.since.get(commit);
  }

  /** The place of a commit on the line, or `undefined`. */
  indexOf(commit: string): number | undefined {
    const index = this.since.get(commit);
    return index !== undefined && this.line[index] === commit ? index : undefined;
  }

  /** Whether the line leaves the first parents somewhere from `index` on: git's own log does not follow it. */
  turnsAfter(index: number): boolean {
    this.lastTurn ??= this.line.findLastIndex(
      (commit, at) =>
        at < this.line.length - 1 && this.graph.parents.get(commit)?.[0] !== this.line[at + 1],
    );
    return this.lastTurn >= index;
  }

  parentsOf(commit: string): readonly string[] {
    return this.graph.parents.get(commit) ?? [];
  }

  /**
   * The result of `work`, which asks for names ({@link laterKeys}, {@link earlierKeys}) and must do nothing else: it
   * runs again when an older version had to be read to tell whether two branches mean the same element.
   */
  settle<T>(work: () => T): Promise<T> {
    return this.graph.settle(work);
  }

  /** Whether `commit` is a merge of which nobody can say which side is the ref's own. */
  isOpen(commit: string): boolean {
    return this.graph.lineParent(commit).open;
  }

  /** Whether `commit` is, or contains, `other`. */
  reaches(commit: string, other: string): boolean {
    return this.graph.reaches(commit, other);
  }

  /**
   * What `key`, as it was at `commit`, may be called in the version at `index`. Almost always one name; more
   * when it was renamed on one side of a merge only, or differently on both, where only the version tells;
   * the likely ones first.
   */
  laterKeys(key: string, commit: string, index = 0): ReadonlySet<string> {
    const names = [...this.later(this.graph.keys, key, commit, index)];
    return new Set(names.sort(([, a], [, b]) => Number(b) - Number(a)).map(([name]) => name));
  }

  /**
   * What an element may be called now that was once called `key`, when nobody knows in which version: what it became
   * after the last rename that took the name away. None when no recorded rename did.
   */
  keysSince(key: string): ReadonlySet<string> {
    const left = this.graph.keys.naming(key).findLast((step) => step.later.has(key));
    const before = left === undefined ? undefined : this.parentsOf(left.commit)[0];
    return before === undefined ? new Set() : this.laterKeys(key, before);
  }

  /**
   * What `key`, as it is in the version at `index`, may have been called at `older`, the likeliest first; none
   * when the name was free there or belonged to something else.
   */
  earlierKeys(key: string, older: string, index = 0): EarlierName[] {
    return this.earlier(this.graph.keys, key, older, index);
  }

  /** Where the file at `path` in the version at `index` may have lain at `older`, the likeliest first. */
  earlierPaths(path: string, older: string, index = 0): string[] {
    const moved = this.earlier(this.graph.paths, path, older, index).map(({ name }) => name);
    return [...new Set([...moved, path])];
  }

  /**
   * Follows the renames after `commit` along the graph; `false` for a name that is only possible. A rename on
   * another side of a merge is one of the same element when the version both sides left from had the name. It
   * is then the likely name; the old one stays possible, since a conflict may have been decided for it.
   */
  private later(
    steps: Steps,
    name: string,
    commit: string,
    index: number,
  ): ReadonlyMap<string, boolean> {
    if (steps.naming(name).length === 0) return new Map([[name, true]]);
    const names: KnownName[] = [
      { name, since: commit, until: undefined, gone: false, likely: true },
      ...this.formerNames(steps, name, commit),
    ];
    for (const step of steps.all) {
      if (!this.contains(step.commit, index) || this.reaches(commit, step.commit)) continue;
      const found: KnownName[] = [];
      for (const known of names) {
        const to = step.later.get(known.name);
        if (to === undefined) continue;
        const beside = !this.reaches(step.commit, known.since);
        // Beside a rename that was followed already this one is about another name.
        if (beside && known.since !== commit) continue;
        // A former name is known only where the rename that ended it is not.
        if (known.until !== undefined && (!beside || this.reaches(step.commit, known.until))) {
          continue;
        }
        // On the way to this rename the name was given away or given anew: another element's.
        const reused = steps.naming(known.name).some(
          (other) =>
            other !== step &&
            // The same rename on another side of a merge gave it to the same element.
            !names.some((one) => one.name === known.name && one.since === other.commit) &&
            this.reaches(step.commit, other.commit) &&
            !this.reaches(known.since, other.commit),
        );
        if (reused) continue;
        let { likely } = known;
        if (!beside) known.gone = true;
        else {
          const base = this.graph.base(commit, step.commit);
          if (base === undefined) continue;
          if (steps === this.graph.keys && !this.graph.existed(base, known.name)) continue;
          if (known.until === undefined) {
            // Given away and back, or anew, on this side: whether it is the same one is not told.
            likely = !steps
              .naming(name)
              .some(
                (other) =>
                  this.reaches(commit, other.commit) && !this.reaches(step.commit, other.commit),
              );
            if (likely) known.likely = false;
          }
        }
        found.push({ name: to, since: step.commit, until: undefined, gone: false, likely });
      }
      for (const known of names) {
        // Given to another element: whatever bore the name before was deleted. Not where it was still there, since a `local`
        // element mapped onto one of the catalog takes the name of that one without ending it.
        const given =
          !known.gone &&
          known.until === undefined &&
          this.reaches(step.commit, known.since) &&
          step.commit !== known.since &&
          [...step.later].some(
            ([from, to]) =>
              to === known.name && !names.some((one) => one.name === from && !one.gone),
          );
        if (!given) continue;
        const [before] = this.parentsOf(step.commit);
        if (steps !== this.graph.keys || before === undefined) continue;
        if (!this.graph.existed(before, known.name)) known.gone = true;
      }
      names.push(...found);
    }
    const later = new Map<string, boolean>();
    for (const known of names) {
      if (known.gone || known.until !== undefined) continue;
      later.set(known.name, known.likely || later.get(known.name) === true);
    }
    return later;
  }

  /** What `name` was called before `commit`: a branch that left before then knows it by such a name. */
  private formerNames(steps: Steps, name: string, commit: string): KnownName[] {
    const names: KnownName[] = [];
    let current = name;
    for (const step of steps.all.toReversed()) {
      if (!this.reaches(commit, step.commit)) continue;
      const from = [...step.later].find(([, to]) => to === current)?.[0];
      if (from !== undefined) {
        names.push({ name: from, since: commit, until: step.commit, gone: false, likely: true });
        current = from;
        // Given away there: whatever bears the name since is something new.
      } else if (step.later.has(current)) break;
    }
    return names;
  }

  private earlier(steps: Steps, name: string, older: string, index: number): EarlierName[] {
    if (steps.naming(name).length === 0) return [{ name, certain: true, instead: [] }];
    const names = new Set([name]);
    for (const step of steps.all.toReversed()) {
      if (!this.contains(step.commit, index) || this.reaches(older, step.commit)) continue;
      for (const [from, to] of step.later) if (names.has(to)) names.add(from);
    }
    // What the side of `older` made of these names itself.
    for (const step of steps.all) {
      if (!this.reaches(older, step.commit)) continue;
      for (const [from, to] of step.later) if (names.has(from)) names.add(to);
    }
    return [...names]
      .map((earlier) => ({ earlier, now: this.later(steps, earlier, older, index) }))
      .filter(({ now }) => now.has(name))
      .map(({ earlier, now }) => {
        const certain = now.get(name) === true;
        return {
          name: earlier,
          certain,
          instead: [...now].flatMap(([other, likely]) => (likely && other !== name ? [other] : [])),
          // Of two certain ones the renamed one: the element that bore the name itself is gone.
          rank: (certain ? 0 : 2) + ((earlier === name) === certain ? 1 : 0),
        };
      })
      .sort((a, b) => a.rank - b.rank)
      .map(({ rank: _, ...earlier }) => earlier);
  }
}

/** A name an element had, from `since` on. */
interface KnownName {
  readonly name: string;
  readonly since: string;
  /** For a former name: the commit whose rename ended it. */
  readonly until: string | undefined;
  gone: boolean;
  likely: boolean;
}

/** A name in an older version that may have become the asked one. */
export interface EarlierName {
  readonly name: string;
  /** It did, unless a conflict was decided against its rename. */
  readonly certain: boolean;
  /** The other names it more likely has now: where one of them exists, this is the earlier name of that one. */
  readonly instead: readonly string[];
}

/** One update of `main` or a scenario; `from` is `null` for a new branch. */
export interface RefMove {
  readonly from: string | null;
  readonly to: string;
}

/** The commits a write was recorded for, and every update of `main` and the scenarios in their order. */
async function refVersions(
  db: HistoryDependencies["db"],
): Promise<{ recorded: string[]; updates: RefMove[] }> {
  const [recorded, updates] = await Promise.all([
    db
      .selectDistinct({ commit: documentApprovals.commit })
      .from(documentApprovals)
      .where(eq(documentApprovals.fromCommit, false)),
    db
      .select({ from: auditEvents.oldCommit, to: auditEvents.newCommit })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.type, "ref-update"),
          or(eq(auditEvents.ref, "main"), like(auditEvents.ref, "scenario/%")),
        ),
      )
      .orderBy(auditEvents.id),
  ]);
  return {
    recorded: recorded.map(({ commit }) => commit),
    updates: updates.flatMap(({ from, to }) => (to === null ? [] : [{ from, to }])),
  };
}

/** A document in one version: under which key, where it is declared, and its text. */
export interface DocumentPlace {
  readonly key: string;
  /** The `.c4v` file that declares it. */
  readonly source: string;
  readonly file: string | undefined;
  /** The content id of its text; `undefined` when there is none that can be read. */
  readonly content: string | undefined;
  readonly describes: readonly { readonly target: string; readonly step?: string }[];
}

/** One commit that may have changed the document. */
export interface DocumentChange {
  readonly commit: PathCommit;
  /** The history the commit lies on the line of, and its place there. */
  readonly history: RefHistory;
  readonly index: number;
  readonly after: DocumentPlace;
  /** The document in the version before, under its earlier key; `null` when that had none. */
  readonly before: DocumentPlace | null;
  /** The commit of the version before: not always the first parent, and the last readable one. */
  readonly parent: string | null;
  /** With `before` `null`: nothing before it could be read, so where the document began is not known. */
  readonly unreadable: boolean;
  /** Versions of the other side of a merge are left out here, and which side was the ref's is not known. */
  readonly skipped: boolean;
}

/** Commits read from git at once, for the text and for the declaration. */
const PAGE = 100;

/** Commits of a history looked at: a longer one is told as incomplete. */
const MAX_COMMITS = 1000;

/** Times the walk starts again, at another file name or on the other side of a merge. */
const MAX_STARTS = 200;

/** The lines of a `.c4v` file that say which text a document has and what it describes. */
const DECLARATION_LINE = "(^|[^A-Za-z0-9_])(document|file|describes)([^A-Za-z0-9_]|$)";

/** Versions looked at for the last one that can be read. */
const UNREADABLE_MAX = 500;

/**
 * The commits that may have changed `document`, newest first, from the history's head down to the one that brought
 * it, following the renames and moves the app recorded. A history longer than `maxCommits` ends with the
 * commit that last wrote the text at hand, told as `unreadable`.
 */
export async function* documentChanges(
  deps: HistoryDependencies,
  start: RefHistory,
  document: DocumentPlace,
  options: { readonly reader?: DocumentReader; readonly maxCommits?: number } = {},
): AsyncGenerator<DocumentChange, void> {
  const { models } = deps;
  const { reader = new DocumentReader(models), maxCommits = MAX_COMMITS } = options;
  let history = start;
  let place = document;
  let from: string | undefined = history.head;
  let last = history.head;
  let looked = 0;
  for (let starts = 0; from !== undefined && looked < maxCommits && starts < MAX_STARTS; starts++) {
    const page = await candidates(models, history, from, place);
    from = page.next === undefined ? undefined : history.line[page.next];
    const versions = page.commits.flatMap(({ commit, index }) => [
      commit.commit,
      ...commit.parents,
      ...history.line.slice(index + 1, index + 2),
    ]);
    await reader.load(versions, place);
    for (const { commit, index } of page.commits) {
      looked++;
      last = commit.commit;
      const after = place;
      let view = history;
      let parent = history.line[index + 1] ?? null;
      let before = parent === null ? null : await reader.before(history, index, place, parent);
      let skipped = false;
      const unreadable = before === UNREADABLE;
      if (before === UNREADABLE) {
        ({ parent, before } = await lastReadable(reader, history, index, place));
      } else if (parent !== null && before?.content !== place.content && history.isOpen(last)) {
        const other = await otherSide(models, reader, history, { commit, index }, place, before);
        if (other !== undefined) {
          skipped = other.skipped;
          if (other.side !== undefined) {
            ({ parent, place: before } = other.side);
            view = history.at(other.side.parent);
          }
        }
      }
      yield {
        commit,
        history,
        index,
        after,
        before,
        parent,
        unreadable: unreadable && before === null,
        skipped,
      };
      if (before === null || parent === null) return;
      place = before;
      if (
        unreadable ||
        view !== history ||
        before.source !== after.source ||
        before.file !== after.file
      ) {
        // From there on: another side, or its files had other names, whose own commits count.
        history = view;
        from = parent;
        break;
      }
    }
  }
  const index = history.indexOf(from ?? last) ?? 0;
  const files = place.file === undefined ? [] : [place.file];
  const [text] = (await changing(models, history, index, files, null, 1)).found;
  if (text !== undefined) {
    const end = { before: null, parent: null, unreadable: true, skipped: false };
    yield { commit: text, history, index, after: place, ...end };
  }
}

/** The last version before the one at `index` whose declaration of the document can be read. */
async function lastReadable(
  reader: DocumentReader,
  history: RefHistory,
  index: number,
  place: DocumentPlace,
): Promise<{ parent: string | null; before: DocumentPlace | null }> {
  for (let at = index + 2; at < index + 2 + UNREADABLE_MAX; at += PAGE / 2) {
    const commits = history.line.slice(at, at + PAGE / 2);
    if (commits.length === 0) break;
    await reader.load(commits, place);
    for (const commit of commits) {
      const before = await reader.before(history, index, place, commit);
      if (before !== UNREADABLE) return { parent: commit, before };
    }
  }
  return { parent: null, before: null };
}

/**
 * For a merge of which nobody can say which side is the ref's own: `side` is the parent it took the text from as it
 * is, when that is not the first one. The text is then its author's, not the one's who merged. `skipped` when
 * the list leaves out a side that had a text of its own.
 */
async function otherSide(
  models: HistoryModels,
  reader: DocumentReader,
  history: RefHistory,
  { commit, index }: Candidate,
  place: DocumentPlace,
  first: DocumentPlace | null,
): Promise<
  { side?: { parent: string; place: DocumentPlace } | undefined; skipped: boolean } | undefined
> {
  if (place.content === undefined || commit.parent === null) return undefined;
  const at = (older: string) => reader.before(history, index, place, older);
  let skipped = false;
  for (const parent of commit.parents.slice(1)) {
    const then = await at(parent);
    if (then === UNREADABLE || then === null) continue;
    const base = await models.mergeBase(commit.parent, parent);
    const common = base === null ? null : await at(base);
    const left = common === UNREADABLE ? undefined : common?.content;
    if (then.content === place.content) {
      return { side: { parent, place: then }, skipped: first !== null && first.content !== left };
    }
    if (then.content !== left) skipped = true;
  }
  return { skipped };
}

/** Commits of a line that left the first parents looked at by one git process. */
const LINE_PAGE = 2000;

/** The commits of the history's line from `from` on that changed one of `paths`, newest first. */
async function changing(
  models: HistoryModels,
  history: RefHistory,
  from: number,
  paths: readonly string[],
  pattern: string | null,
  limit: number,
): Promise<{ found: PathCommit[]; end: number }> {
  if (paths.length === 0) return { found: [], end: Number.POSITIVE_INFINITY };
  const ended = (found: PathCommit[], end: number) => {
    const last = found.length === limit ? found.at(-1) : undefined;
    return { found, end: Math.min(end, history.indexOf(last?.commit ?? "") ?? end) };
  };
  if (!history.turnsAfter(from)) {
    const head = history.line[from] as string;
    return ended(
      await models.commitsChanging(head, paths, pattern, limit),
      Number.POSITIVE_INFINITY,
    );
  }
  const line = history.line.slice(from, from + LINE_PAGE + 1);
  const found = await models.commitsChangingAlong(line, paths, pattern);
  const whole = line.length <= LINE_PAGE;
  return ended(
    found.slice(0, limit).map((commit) => {
      const parents = history.parentsOf(commit.commit);
      return { ...commit, parents, parent: parents[0] ?? null };
    }),
    whole ? Number.POSITIVE_INFINITY : from + LINE_PAGE - 1,
  );
}

/** The places on the history's line of the newest `limit` commits from `from` on that changed one of `paths`, newest first. */
export async function commitsTouching(
  models: HistoryModels,
  history: RefHistory,
  from: number,
  paths: readonly string[],
  limit: number,
): Promise<number[]> {
  const { found } = await changing(models, history, from, paths, null, limit);
  return found.flatMap(({ commit }) => history.indexOf(commit) ?? []).sort((a, b) => a - b);
}

interface Candidate {
  readonly commit: PathCommit;
  readonly index: number;
}

/**
 * The commits from `from` on that changed the text or a line of the declaration, newest first, and the index to
 * go on at when there may be more.
 */
async function candidates(
  models: HistoryModels,
  history: RefHistory,
  from: string,
  place: DocumentPlace,
): Promise<{ commits: Candidate[]; next: number | undefined }> {
  const start = history.indexOf(from) ?? 0;
  const lists = await Promise.all([
    changing(models, history, start, place.file === undefined ? [] : [place.file], null, PAGE),
    changing(models, history, start, [place.source], DECLARATION_LINE, PAGE),
  ]);
  const found = new Map<string, Candidate>();
  for (const commit of lists.flatMap((list) => list.found)) {
    const index = history.indexOf(commit.commit);
    if (index !== undefined) found.set(commit.commit, { commit, index });
  }
  /** The newest index at which one of the two lists was cut. */
  const end = Math.min(...lists.map((list) => list.end));
  return {
    commits: [...found.values()]
      .filter(({ index }) => index <= end)
      .sort((a, b) => a.index - b.index),
    next: end === Number.POSITIVE_INFINITY ? undefined : end + 1,
  };
}

/** A version whose declaring file cannot be read: broken syntax, or not UTF-8. */
const UNREADABLE = "unreadable";

/** Texts of declaring files kept compiled, over all requests. */
const DECLARATIONS = 1000;

/** What the texts of declaring files declare, by a hash of the text; the oldest go first. */
export type DeclarationCache = Map<string, Promise<Declarations>>;

/** What one `.c4v` file declares. */
interface Declarations {
  readonly documents: ReadonlyMap<string, Pick<DocumentPlace, "file" | "describes">>;
  readonly broken: boolean;
}

/**
 * Reads documents of old versions, each from the one file that declares it, compiled alone and outside the
 * compile cache as the status history of a process does. The files of a page of commits are read at once
 * ({@link load}), and the same text is compiled once, for all documents of a sweep.
 */
export class DocumentReader {
  private readonly models: HistoryModels;
  private readonly compiled: DeclarationCache;
  private texts: ReadonlyMap<string, string> = new Map();
  private absent: ReadonlySet<string> = new Set();

  constructor(models: HistoryModels, compiled: DeclarationCache = new Map()) {
    this.models = models;
    this.compiled = compiled;
  }

  /** Reads the files of `place` at `commits`, for the calls that follow. */
  async load(commits: readonly string[], place: DocumentPlace): Promise<void> {
    const absent = new Set<string>();
    this.texts = await this.models.readFileVersions(
      commits,
      [WORKSPACE_CONFIG_FILE, place.source, ...(place.file === undefined ? [] : [place.file])],
      absent,
    );
    this.absent = absent;
  }

  /** The document `place` of the version at `index`, as it was at `older`, a commit before it. */
  async before(
    history: RefHistory,
    index: number,
    place: DocumentPlace,
    older: string,
  ): Promise<DocumentPlace | null | typeof UNREADABLE> {
    let unreadable = false;
    const found: { place: DocumentPlace; certain: boolean }[] = [];
    const names = await history.settle(() => history.earlierKeys(place.key, older, index));
    for (const { name, certain } of names) {
      for (const source of history.earlierPaths(place.source, older, index)) {
        const read = await this.at(older, name, source);
        if (read === UNREADABLE) unreadable = true;
        else if (read !== null) found.push({ place: read, certain });
      }
    }
    // Where names leave a choice, the same text tells, then the same file. A name that is only possible needs the
    // text: the file may have been given to a new document as well.
    const files = place.file === undefined ? [] : history.earlierPaths(place.file, older, index);
    const certain = found.filter((one) => one.certain);
    const chosen =
      found.find((one) => place.content !== undefined && one.place.content === place.content) ??
      certain.find((one) => one.place.file !== undefined && files.includes(one.place.file)) ??
      certain[0];
    return chosen?.place ?? (unreadable ? UNREADABLE : null);
  }

  private async at(
    commit: string,
    key: string,
    source: string,
  ): Promise<DocumentPlace | null | typeof UNREADABLE> {
    let declared: Declarations;
    try {
      const text = await this.textOf(commit, source);
      if (text === null) return null;
      declared = await this.declarations(
        source,
        text,
        await this.textOf(commit, WORKSPACE_CONFIG_FILE),
      );
    } catch (error) {
      if (isUnreadable(error)) return UNREADABLE;
      throw error;
    }
    const document = declared.documents.get(key);
    // Of a file with a syntax error only a part is known: what it lacks may just not be readable.
    if (document === undefined) return declared.broken ? UNREADABLE : null;
    if (document.file === undefined && declared.broken) return UNREADABLE;
    const written = document.file === undefined ? null : await this.textOf(commit, document.file);
    const readable = written !== null && Buffer.byteLength(written) <= MAX_DOCUMENT_BYTES;
    return { key, source, ...document, content: readable ? contentIdOf(written) : undefined };
  }

  private async textOf(commit: string, path: string): Promise<string | null> {
    const name = `${commit}:${path}`;
    if (this.absent.has(name)) return null;
    return this.texts.get(name) ?? (await this.models.readFile(commit, path));
  }

  private declarations(source: string, text: string, config: string | null): Promise<Declarations> {
    const id = createHash("sha256")
      .update(JSON.stringify([source, text, config]))
      .digest("base64");
    let reading = this.compiled.get(id);
    if (reading === undefined) {
      reading = this.compile(source, text, config);
      this.compiled.set(id, reading);
      reading.catch(() => this.compiled.delete(id));
      const [oldest] = this.compiled.keys();
      if (this.compiled.size > DECLARATIONS && oldest !== undefined) this.compiled.delete(oldest);
    }
    return reading;
  }

  private async compile(
    source: string,
    text: string,
    config: string | null,
  ): Promise<Declarations> {
    const files = new Map([[source, text]]);
    if (config !== null) files.set(WORKSPACE_CONFIG_FILE, config);
    const { model, diagnostics } = await this.models.compileUncached(files);
    return {
      documents: new Map(
        elementsOfKind(model, "document").map(({ key, file, describes }) => [
          key,
          { file, describes },
        ]),
      ),
      broken: diagnostics.some(({ code }) => code.startsWith("C4V-SYN-")),
    };
  }
}

/** Whether a read failed because of what a version holds, not because of git or the database. */
export function isUnreadable(error: unknown): boolean {
  return (
    error instanceof WorkspaceError &&
    (error.code === "invalid-encoding" || error.code === "invalid-path")
  );
}

/**
 * Whether a document that begins with `change` was there before under another name or in another file, which no
 * recorded rename or move tells (a push, a restored repository): its history before is not known.
 */
export async function cameFromElsewhere(
  models: HistoryModels,
  { history, index, commit, parent, after, unreadable }: DocumentChange,
): Promise<boolean> {
  if (unreadable) return true;
  if (parent === null) return false;
  let then: CompanyModel;
  let now: CompanyModel;
  try {
    [then, now] = (await Promise.all(
      [parent, commit.commit].map(async (at) => (await models.readCompiled(at)).result.model),
    )) as [CompanyModel, CompanyModel];
  } catch (error) {
    if (isUnreadable(error)) return true;
    throw error;
  }
  const later = await history.settle(() =>
    elementsOfKind(then, "document").map((document) => ({
      document,
      names: history.laterKeys(document.key, parent, index),
    })),
  );
  return later.some(({ document, names }) => {
    // Still there: another document, whose name, file or text this one only shares.
    const still = [...names].some(
      (name) => name !== after.key && now.elements[name as ElementKey]?.kind === "document",
    );
    if (still) return false;
    return (
      names.has(after.key) ||
      (document.file !== undefined && document.file === after.file) ||
      (document.content !== undefined && document.content === after.content)
    );
  });
}
