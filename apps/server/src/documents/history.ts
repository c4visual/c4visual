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
import type { Database } from "../db/client.ts";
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
  | "readFile"
  | "readFileVersions"
  | "compileUncached"
  | "readCompiled"
>;

export interface HistoryDependencies {
  readonly models: HistoryModels;
  readonly db: Pick<Database, "select">;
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
  private readonly from = new Set<string>();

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
        this.from.add(from);
        for (const name of new Set([from, to])) {
          const steps = this.byName.get(name);
          if (steps === undefined) this.byName.set(name, [step]);
          else steps.push(step);
        }
      }
    }
  }

  renames(name: string): boolean {
    return this.from.has(name);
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
  /** The histories of single commits of it, by their head. */
  readonly views = new Map<string, RefHistory>();
  private readonly numbers = new Map<string, number>();
  /** What a commit contains, one bit for each commit's number. */
  private readonly contained = new Map<string, Uint8Array>();

  constructor(parents: ReadonlyMap<string, readonly string[]>, keys: Steps, paths: Steps) {
    this.parents = parents;
    this.keys = keys;
    this.paths = paths;
    for (const commit of parents.keys()) this.numbers.set(commit, this.numbers.size);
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

const hasBit = (bits: Uint8Array, number: number) =>
  ((bits[number >> 3] as number) & (1 << (number & 7))) !== 0;

/**
 * A commit with everything it contains. `line` is its own line of commits, itself first, each followed by its
 * first parent: the versions a ref had. A place on it is told by its index, so a larger one is older.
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
    for (let at: string | undefined = head; at !== undefined; at = graph.parents.get(at)?.[0]) {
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
    const [parents, renamed, moved] = await Promise.all([
      deps.models.commitParents(head),
      deps.models.trailersBetween(null, head, RENAMED_KEY_TRAILER),
      deps.models.trailersBetween(null, head, MOVED_PATH_TRAILER),
    ]);
    // Only the app's own commits (ADR-0021): a pushed trailer is the client's word.
    const own = await appWrittenCommits(deps.db, [
      ...new Set([...renamed, ...moved].map(({ commit }) => commit)),
    ]);
    return new RefHistory(head, new Graph(parents, new Steps(renamed, own), new Steps(moved, own)));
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

  /** Whether `commit` is, or contains, `other`. */
  reaches(commit: string, other: string): boolean {
    return this.graph.reaches(commit, other);
  }

  /**
   * What `key`, as it was at `commit`, may be called in the version at `index`. Almost always one name;
   * more when two sides of a merge renamed it differently, where only the version itself tells.
   */
  laterKeys(key: string, commit: string, index = 0): ReadonlySet<string> {
    return this.later(this.graph.keys, key, commit, index);
  }

  /**
   * What `key`, as it is in the version at `index`, may have been called at `older`, the likeliest first; none
   * when the name was free there or belonged to something else.
   */
  earlierKeys(key: string, older: string, index = 0): string[] {
    return this.earlier(this.graph.keys, key, older, index);
  }

  /** Where the file at `path` in the version at `index` may have lain at `older`, the likeliest first. */
  earlierPaths(path: string, older: string, index = 0): string[] {
    return [...new Set([...this.earlier(this.graph.paths, path, older, index), path])];
  }

  /** Follows the renames after `commit` along the graph: one applies only to a name its own past knows. */
  private later(steps: Steps, name: string, commit: string, index: number): ReadonlySet<string> {
    if (!steps.renames(name)) return new Set([name]);
    /** Names it had, each with the commit since which; `gone` when it was renamed away from there. */
    const names: { name: string; since: string; gone: boolean }[] = [
      { name, since: commit, gone: false },
    ];
    for (const step of steps.all) {
      if (!this.contains(step.commit, index) || this.reaches(commit, step.commit)) continue;
      const found: typeof names = [];
      for (const known of names) {
        const to = step.later.get(known.name);
        if (to === undefined) continue;
        const parallel = !this.reaches(step.commit, known.since);
        // Beside `commit` a rename counts; beside a later rename it is about another name.
        if (parallel && known.since !== commit) continue;
        // On the way to this rename the name was given away or given anew: another element's.
        if (this.touched(steps, known.name, step.commit, known.since, step)) continue;
        // On this side as well: both names are possible.
        const both = parallel && this.touched(steps, known.name, known.since, step.commit);
        if (!both) known.gone = true;
        found.push({ name: to, since: step.commit, gone: false });
      }
      names.push(...found);
    }
    return new Set(names.filter(({ gone }) => !gone).map((known) => known.name));
  }

  /** Whether a rename `commit` contains and `other` does not, but for `except`, was from or to `name`. */
  private touched(
    steps: Steps,
    name: string,
    commit: string,
    other: string,
    except?: Step,
  ): boolean {
    return steps
      .naming(name)
      .some(
        (step) =>
          step !== except && this.reaches(commit, step.commit) && !this.reaches(other, step.commit),
      );
  }

  private earlier(steps: Steps, name: string, older: string, index: number): string[] {
    const names = new Set([name]);
    for (const step of steps.all.toReversed()) {
      if (!this.contains(step.commit, index) || this.reaches(older, step.commit)) continue;
      for (const [from, to] of step.later) if (names.has(to)) names.add(from);
    }
    return [...names]
      .map((earlier) => ({ earlier, now: this.later(steps, earlier, older, index) }))
      .filter(({ now }) => now.has(name))
      .map(({ earlier, now }) => ({
        earlier,
        // Certain before possible; a renamed one before the name itself, whose element may be gone.
        rank: (now.size === 1 ? 0 : 2) + (earlier === name ? 1 : 0),
      }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ earlier }) => earlier);
  }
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
  /**
   * The commit of the version before. Not always the first parent: where a `git pull` was merged and pushed
   * it is the side the text came from.
   */
  readonly parent: string | null;
  /** With `before` `null`: nothing before it could be read, so where the document began is not known. */
  readonly unreadable: boolean;
}

/** Commits read from git at once, for the text and for the declaration. */
const PAGE = 100;

/** Commits of a history looked at: a longer one is told as incomplete. */
const MAX_COMMITS = 1000;

/** Times the walk starts again, at another file name or on the other side of a merge. */
const MAX_STARTS = 200;

/** The lines of a `.c4v` file that say which text a document has and what it describes. */
const DECLARATION_LINE = "(^|[^A-Za-z0-9_])(document|file|describes)([^A-Za-z0-9_]|$)";

/**
 * The commits that may have changed `document`, newest first, from the history's head down to the one that brought
 * it, following the renames and moves the app recorded. Ends without that last one when the history is
 * longer than `maxCommits`.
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
  /** The commit whose version before could not be read: the next one that can be is compared with it. */
  let open: Candidate | undefined;
  let looked = 0;
  for (let starts = 0; from !== undefined && looked < maxCommits && starts < MAX_STARTS; starts++) {
    const page = await candidates(models, history, from, place);
    from = page.next === undefined ? undefined : history.line[page.next];
    await reader.load(
      page.commits.flatMap(({ commit }) => [commit.commit, ...commit.parents]),
      place,
    );
    for (const candidate of page.commits) {
      const { commit, index } = candidate;
      looked++;
      if (open !== undefined) {
        const then = await reader.before(history, open.index, place, commit.commit);
        if (then === UNREADABLE) continue;
        yield {
          ...open,
          history,
          after: place,
          before: then,
          parent: commit.commit,
          unreadable: then === null,
        };
        if (then === null) return;
        open = undefined;
        const renamed = then.source !== place.source || then.file !== place.file;
        place = then;
        if (renamed) {
          from = commit.commit;
          break;
        }
      }
      let parent = commit.parent;
      let before = parent === null ? null : await reader.before(history, index, place, parent);
      if (before === UNREADABLE) {
        open = candidate;
        continue;
      }
      const pulled =
        before?.content === place.content
          ? undefined
          : await otherSide(models, reader, history, candidate, place);
      if (pulled !== undefined) ({ parent, place: before } = pulled);
      const after = place;
      yield { commit, history, index, after, before, parent, unreadable: false };
      if (before === null) return;
      place = before;
      if (pulled !== undefined) {
        history = history.at(pulled.parent);
        from = pulled.parent;
        break;
      }
      if (before.source !== after.source || before.file !== after.file) {
        // Its files had other names before: their own commits, from there on.
        from = parent ?? undefined;
        break;
      }
    }
  }
  if (open !== undefined && from === undefined) {
    yield { ...open, history, after: place, before: null, parent: null, unreadable: true };
  }
}

/**
 * The parent a merge took the text from as it is, when that is not the first one: a `git pull` that was pushed,
 * where the ref's own versions are on the other side, or a branch merged outside the app. A merge of the
 * app stays the version it is: its first parent is always the ref it was merged into. Told by the
 * trailer, not by the app's records, so it is the same after a restore; both histories are true, and the
 * trailer decides nothing but which one is shown.
 */
async function otherSide(
  models: HistoryModels,
  reader: DocumentReader,
  history: RefHistory,
  { commit, index }: Candidate,
  place: DocumentPlace,
): Promise<{ parent: string; place: DocumentPlace } | undefined> {
  if (place.content === undefined || commit.parent === null) return undefined;
  for (const parent of commit.parents.slice(1)) {
    const then = await reader.before(history, index, place, parent);
    if (then === UNREADABLE || then?.content !== place.content) continue;
    const origins = await models.trailersBetween(commit.parent, commit.commit, ORIGIN_TRAILER);
    if (origins.some((origin) => origin.commit === commit.commit)) return undefined;
    return { parent, place: then };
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
  return {
    commits: [...found.values()]
      .filter(({ index }) => index <= end)
      .sort((a, b) => a.index - b.index),
    next: end === Number.POSITIVE_INFINITY ? undefined : end + 1,
  };
}

/** A version whose declaring file cannot be read: broken syntax, or not UTF-8. */
const UNREADABLE = "unreadable";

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
  private readonly compiled = new Map<string, Promise<Declarations>>();
  private texts: ReadonlyMap<string, string> = new Map();
  private absent: ReadonlySet<string> = new Set();

  constructor(models: HistoryModels) {
    this.models = models;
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
    for (const key of history.earlierKeys(place.key, older, index)) {
      for (const source of history.earlierPaths(place.source, older, index)) {
        const found = await this.at(older, key, source);
        if (found === UNREADABLE) unreadable = true;
        else if (found !== null) return found;
      }
    }
    return unreadable ? UNREADABLE : null;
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
    if (names.has(after.key)) return true;
    // Still there: another document, whose file or text this one only shares.
    if ([...names].some((name) => now.elements[name as ElementKey]?.kind === "document")) {
      return false;
    }
    return (
      (document.file !== undefined && document.file === after.file) ||
      (document.content !== undefined && document.content === after.content)
    );
  });
}
