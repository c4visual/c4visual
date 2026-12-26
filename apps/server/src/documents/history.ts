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
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentApprovals } from "../db/schema.ts";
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
  | "pathCommit"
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
  /** Commits known to have been versions of a ref: the app's own, and those a write was recorded for. */
  private readonly versions: ReadonlySet<string>;
  /** The app's merges: their first parent is the ref they were merged into. */
  private readonly ownMerges: ReadonlySet<string>;
  private readonly before = new Map<string, LineParent>();
  /** The histories of single commits of it, by their head. */
  readonly views = new Map<string, RefHistory>();
  private readonly numbers = new Map<string, number>();
  /** What a commit contains, one bit for each commit's number. */
  private readonly contained = new Map<string, Uint8Array>();

  constructor(
    parents: ReadonlyMap<string, readonly string[]>,
    keys: Steps,
    paths: Steps,
    own: ReadonlySet<string>,
    recorded: ReadonlySet<string>,
  ) {
    this.parents = parents;
    this.keys = keys;
    this.paths = paths;
    this.ownMerges = own;
    this.versions = new Set([...own, ...recorded]);
    for (const commit of parents.keys()) this.numbers.set(commit, this.numbers.size);
  }

  /**
   * The version before `commit` on a ref: its first parent, but for a merge made outside the app whose other side
   * is the one with versions of the ref (a `git pull` that was pushed). `open` when neither side is known to have
   * any, as in a repository adopted from elsewhere.
   */
  lineParent(commit: string): LineParent {
    let found = this.before.get(commit);
    if (found === undefined) {
      const [first, ...others] = this.parents.get(commit) ?? [];
      found = { parent: first, open: false };
      if (first !== undefined && others.length > 0 && !this.ownMerges.has(commit)) {
        const published = (side: string, other: string) =>
          [...this.versions].some((one) => this.reaches(side, one) && !this.reaches(other, one));
        // With nothing of its own the first parent is where the branch was merged into (`--no-ff`).
        const sides = others.filter((other) => !this.reaches(other, first));
        const none = !sides.some((other) => published(first, other));
        const other = none ? sides.find((side) => published(side, first)) : undefined;
        found =
          other === undefined ? { parent: first, open: none } : { parent: other, open: false };
      }
      this.before.set(commit, found);
    }
    return found;
  }

  /** Whether `commit` is, or contains, `other`. */
  reaches(commit: string, other: string): boolean {
    const wanted = this.numbers.get(other);
    if (wanted === undefined) return false;
    let bits = this.contained.get(commit);
    if (bits === undefined) {
      bits = new Uint8Array((this.numbers.size >> 3) + 1);
      const open = [commit];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        const number = this.numbers.get(at);
        if (number === undefined || hasBit(bits, number)) continue;
        bits[number >> 3] = (bits[number >> 3] as number) | (1 << (number & 7));
        open.push(...(this.parents.get(at) ?? []));
      }
      this.contained.set(commit, bits);
    }
    return hasBit(bits, wanted);
  }
}

interface LineParent {
  readonly parent: string | undefined;
  readonly open: boolean;
}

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

  static async read(deps: HistoryDependencies, head: string): Promise<RefHistory> {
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
    // Which side of a merge is shown as the ref's own is told by the trailer alone, so it is the same after a
    // restore without the database; both sides are true, and nothing else depends on it.
    const app = new Set(origins.map(({ commit }) => commit));
    const outside = [...parents].some(([commit, before]) => before.length > 1 && !app.has(commit));
    const recorded = outside
      ? await deps.db
          .selectDistinct({ commit: documentApprovals.commit })
          .from(documentApprovals)
          .where(eq(documentApprovals.fromCommit, false))
      : [];
    return new RefHistory(
      head,
      new Graph(
        parents,
        new Steps(renamed, own),
        new Steps(moved, own),
        app,
        new Set(recorded.map(({ commit }) => commit)),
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

  /** The place of a commit on the line, or `undefined`. */
  indexOf(commit: string): number | undefined {
    const index = this.since.get(commit);
    return index !== undefined && this.line[index] === commit ? index : undefined;
  }

  /** The first place from `index` on that is followed by another commit than its first parent. */
  turnFrom(index: number): number | undefined {
    for (let at = index; at < this.line.length - 1; at++) {
      const commit = this.line[at] as string;
      if (this.graph.parents.get(commit)?.[0] !== this.line[at + 1]) return at;
    }
    return undefined;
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
   * when it was renamed on one side of a merge only, or differently on both, where only the version tells.
   */
  laterKeys(key: string, commit: string, index = 0): ReadonlySet<string> {
    return this.later(this.graph.keys, key, commit, index);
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
   * Follows the renames after `commit` along the graph. One that contains `commit` is certain. One beside it, on
   * another side of a merge, is possible: the trailers do not say whether the name meant the same element
   * there, or whose name the merge kept.
   */
  private later(steps: Steps, name: string, commit: string, index: number): ReadonlySet<string> {
    if (steps.naming(name).length === 0) return new Set([name]);
    const names: KnownName[] = [
      { name, since: commit, until: undefined, gone: false },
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
        if (!beside) known.gone = true;
        found.push({ name: to, since: step.commit, until: undefined, gone: false });
      }
      names.push(...found);
    }
    return new Set(
      names.filter(({ gone, until }) => !gone && until === undefined).map((known) => known.name),
    );
  }

  /** What `name` was called before `commit`: a branch that left before then knows it by such a name. */
  private formerNames(steps: Steps, name: string, commit: string): KnownName[] {
    const names: KnownName[] = [];
    let current = name;
    for (const step of steps.all.toReversed()) {
      if (!this.reaches(commit, step.commit)) continue;
      const from = [...step.later].find(([, to]) => to === current)?.[0];
      if (from !== undefined) {
        names.push({ name: from, since: commit, until: step.commit, gone: false });
        current = from;
        // Given away there: whatever bears the name since is something new.
      } else if (step.later.has(current)) break;
    }
    return names;
  }

  private earlier(steps: Steps, name: string, older: string, index: number): EarlierName[] {
    if (steps.naming(name).length === 0) return [{ name, certain: true }];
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
      .map(({ earlier, now }) => ({
        name: earlier,
        certain: now.size === 1,
        // Of two certain ones the renamed one: the element that bore the name itself is gone.
        rank: (now.size === 1 ? 0 : 2) + ((earlier === name) === (now.size === 1) ? 1 : 0),
      }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ name: earlier, certain }) => ({ name: earlier, certain }));
  }
}

/** A name an element had, from `since` on. */
interface KnownName {
  readonly name: string;
  readonly since: string;
  /** For a former name: the commit whose rename ended it. */
  readonly until: string | undefined;
  gone: boolean;
}

/** A possible name in an older version; `certain` when nothing but the asked one can have become of it. */
export interface EarlierName {
  readonly name: string;
  readonly certain: boolean;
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
          ({ parent, place: before, skipped } = other);
          view = history.at(other.parent);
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
  const [text] =
    place.file === undefined
      ? []
      : await models.commitsChanging(history.line[index] as string, [place.file], null, 1);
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
 * For a merge of which nobody can say which side is the ref's own: the parent it took the text from as it is, when
 * that is not the first one. The text is then its author's, not the one's who merged. `skipped` when the first
 * parent had a text of its own, which the list then leaves out.
 */
async function otherSide(
  models: HistoryModels,
  reader: DocumentReader,
  history: RefHistory,
  { commit, index }: Candidate,
  place: DocumentPlace,
  first: DocumentPlace | null,
): Promise<{ parent: string; place: DocumentPlace; skipped: boolean } | undefined> {
  if (place.content === undefined || commit.parent === null) return undefined;
  for (const parent of commit.parents.slice(1)) {
    const then = await reader.before(history, index, place, parent);
    if (then === UNREADABLE || then?.content !== place.content) continue;
    const base = await models.mergeBase(commit.parent, parent);
    const common = base === null ? null : await reader.before(history, index, place, base);
    const left = common === UNREADABLE ? undefined : common?.content;
    return { parent, place: then, skipped: first !== null && first.content !== left };
  }
  return undefined;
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
  const [texts, declarations] = await Promise.all([
    place.file === undefined ? [] : models.commitsChanging(from, [place.file], null, PAGE),
    models.commitsChanging(from, [place.source], DECLARATION_LINE, PAGE),
  ]);
  const found = new Map<string, Candidate>();
  const turn = history.turnFrom(history.indexOf(from) ?? 0);
  /** The newest index at which one of the two lists was cut. */
  let end = Number.POSITIVE_INFINITY;
  for (const list of [texts, declarations]) {
    for (const commit of list) {
      const index = history.indexOf(commit.commit);
      if (index !== undefined) found.set(commit.commit, { commit, index });
    }
    const last = list.at(-1);
    if (list.length === PAGE && last !== undefined) {
      end = Math.min(end, history.indexOf(last.commit) ?? end);
    }
  }
  if (turn !== undefined && turn <= end) {
    // Git compares a merge with its first parent, and knows nothing of the other side from there on.
    end = turn;
    const commit = await models.pathCommit(history.line[turn] as string);
    found.set(commit.commit, { commit, index: turn });
  }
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
    for (const { name, certain } of history.earlierKeys(place.key, older, index)) {
      for (const source of history.earlierPaths(place.source, older, index)) {
        const read = await this.at(older, name, source);
        if (read === UNREADABLE) unreadable = true;
        else if (read !== null) found.push({ place: read, certain });
      }
    }
    // Where names leave a choice, the same text or the same file tells.
    const files = place.file === undefined ? [] : history.earlierPaths(place.file, older, index);
    const chosen =
      found.find((one) => place.content !== undefined && one.place.content === place.content) ??
      found.find((one) => one.place.file !== undefined && files.includes(one.place.file)) ??
      found.find(({ certain }) => certain);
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
  return elementsOfKind(then, "document").some((document) => {
    const names = history.laterKeys(document.key, parent, index);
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
