import { contentIdOf, type ElementKey, RENAMED_KEY_TRAILER } from "@c4visual/model";
import { type PathCommit, type TrailerCommit, WORKSPACE_CONFIG_FILE } from "@c4visual/workspace";
import type { Database } from "../db/client.ts";
import { appWrittenCommits } from "../model/app-commits.ts";
import type { ModelService } from "../model/model-service.ts";
import { MOVED_PATH_TRAILER } from "../write/trailers.ts";

// The history of a document's text (ADR-0049 §7, #558), read from git alone: which commit a version contains,
// what the app renamed or moved since a commit, and the commits of a ref's own line that changed a document.

/** The parts of `ModelService` a history is read with. */
export type HistoryModels = Pick<
  ModelService,
  | "commitParents"
  | "trailersBetween"
  | "commitsChanging"
  | "readFile"
  | "compileUncached"
  | "readFiles"
>;

export interface HistoryDependencies {
  readonly models: HistoryModels;
  readonly db: Pick<Database, "select">;
}

/** A rename or a move of the app: the later name by the earlier one. */
interface Step {
  readonly commit: string;
  readonly later: ReadonlyMap<string, string>;
}

/** A `<from> -> <to>` trailer value. */
const ARROW_VALUE = /^(\S.*?) -> (\S.*)$/;

/**
 * A commit with everything it contains. `line` is its own line of commits, itself first, each followed by its
 * first parent: the versions a ref had. A place on it is told by its index, so a larger one is older.
 */
export class RefHistory {
  readonly head: string;
  readonly line: readonly string[];
  /** The largest index whose version contains each commit. */
  private readonly since = new Map<string, number>();
  private readonly parents: ReadonlyMap<string, readonly string[]>;
  private readonly renames: readonly Step[];
  private readonly moves: readonly Step[];
  private readonly known = new Map<string, ReadonlySet<string>>();

  private constructor(
    head: string,
    parents: ReadonlyMap<string, readonly string[]>,
    renames: readonly Step[],
    moves: readonly Step[],
  ) {
    this.head = head;
    this.parents = parents;
    this.renames = renames;
    this.moves = moves;
    const line: string[] = [];
    for (let at: string | undefined = head; at !== undefined; at = parents.get(at)?.[0]) {
      line.push(at);
    }
    this.line = line;
    // The oldest version first, so each commit is met at the first version that contains it.
    for (let index = line.length - 1; index >= 0; index--) {
      const open = [line[index] as string];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        if (this.since.has(at)) continue;
        this.since.set(at, index);
        open.push(...(parents.get(at) ?? []));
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
    const steps = (trailers: readonly TrailerCommit[]): Step[] =>
      trailers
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
    return new RefHistory(head, parents, steps(renamed), steps(moved));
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

  /** `commit` and everything it contains; it must be contained in the head. */
  ancestors(commit: string): ReadonlySet<string> {
    let found = this.known.get(commit) as Set<string> | undefined;
    if (found === undefined) {
      found = new Set();
      const open = [commit];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        if (found.has(at)) continue;
        found.add(at);
        open.push(...(this.parents.get(at) ?? []));
      }
      this.known.set(commit, found);
    }
    return found;
  }

  /** What `key`, as it was at `commit`, is called in the version at `index`. */
  laterKey(key: string, commit: string, index = 0): string {
    let current = key;
    for (const step of this.renames) {
      const later = step.later.get(current);
      if (later === undefined || !this.contains(step.commit, index)) continue;
      if (this.ancestors(commit).has(step.commit)) continue;
      current = later;
    }
    return current;
  }

  /** What `key`, as it is in the version at `index`, was called in the one before it on the line. */
  earlierKey(key: string, index: number): string {
    return this.earlier(this.renames, key, index);
  }

  /** Where the file at `path` in the version at `index` lay in the one before it. */
  earlierPath(path: string, index: number): string {
    return this.earlier(this.moves, path, index);
  }

  private earlier(steps: readonly Step[], name: string, index: number): string {
    let current = name;
    // Newest first, and only what this version brought.
    for (const step of [...steps].reverse()) {
      if (this.since.get(step.commit) !== index) continue;
      for (const [from, to] of step.later) {
        if (to !== current) continue;
        current = from;
        break;
      }
    }
    return current;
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

/** One commit of the line that may have changed the document. */
export interface DocumentChange {
  readonly commit: PathCommit;
  readonly index: number;
  readonly after: DocumentPlace;
  /** The document in the version before, under its earlier key; `null` when that had none. */
  readonly before: DocumentPlace | null;
  /**
   * With `before` `null`: the version before held this text or this declaration somewhere else, and no
   * recorded rename or move leads there (a push). Its history before is not known.
   */
  readonly cameFromElsewhere: boolean;
}

/** Commits read from git at once, for the text and for the declaration. */
const PAGE = 100;

/** At most this many pages: a longer history is told as incomplete. */
const MAX_PAGES = 10;

/** The lines of a `.c4v` file that say which text a document has and what it describes. */
const DECLARATION_LINE = "(^|[^A-Za-z0-9_])(document|file|describes)([^A-Za-z0-9_]|$)";

/**
 * The commits of the history's line that may have changed `document`, newest first, from the head down to
 * the one that brought it, following the renames and moves the app recorded. Ends without that last one
 * when the history is longer than what is read.
 */
export async function* documentChanges(
  deps: HistoryDependencies,
  history: RefHistory,
  document: DocumentPlace,
): AsyncGenerator<DocumentChange, void> {
  const placeAt = placeReader(deps.models);
  let place = document;
  let from: string | undefined = history.head;
  for (let page = 0; page < MAX_PAGES && from !== undefined; page++) {
    const { commits, next }: { commits: Candidate[]; next: number | undefined } = await candidates(
      deps.models,
      history,
      from,
      place,
    );
    from = next === undefined ? undefined : history.line[next];
    for (const { commit, index } of commits) {
      const after = place;
      const key = history.earlierKey(after.key, index);
      const source = history.earlierPath(after.source, index);
      const before = commit.parent === null ? null : await placeAt(commit.parent, key, source);
      yield {
        commit,
        index,
        after,
        before,
        cameFromElsewhere:
          before === null &&
          commit.parent !== null &&
          (await liesElsewhere(deps.models, commit.parent, after)),
      };
      if (before === null) return;
      place = before;
      if (before.source !== after.source || before.file !== after.file) {
        // Its files had other names before: their own commits, from there on.
        from = commit.parent ?? undefined;
        break;
      }
    }
  }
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

/**
 * Reads a document at a commit from the one file that declares it, compiled alone outside the compile
 * cache as the status history of a process does. The same text of that file is compiled once.
 */
function placeReader(models: HistoryModels) {
  const compiled = new Map<string, ReturnType<HistoryModels["compileUncached"]>>();
  return async (commit: string, key: string, source: string): Promise<DocumentPlace | null> => {
    const [text, config] = await Promise.all([
      models.readFile(commit, source),
      models.readFile(commit, WORKSPACE_CONFIG_FILE),
    ]);
    if (text === null) return null;
    const files = new Map([[source, text]]);
    if (config !== null) files.set(WORKSPACE_CONFIG_FILE, config);
    const id = JSON.stringify([source, text, config]);
    let compiling = compiled.get(id);
    if (compiling === undefined) {
      compiling = models.compileUncached(files);
      compiled.set(id, compiling);
    }
    const { elements } = (await compiling).model;
    const element = Object.hasOwn(elements, key) ? elements[key as ElementKey] : undefined;
    if (element?.kind !== "document") return null;
    const written = element.file === undefined ? null : await models.readFile(commit, element.file);
    return {
      key,
      source,
      file: element.file,
      content: written === null ? undefined : contentIdOf(written),
      describes: element.describes,
    };
  };
}

/**
 * Whether the version at `commit` declares the document's id in another file: a move or rename no trailer
 * recorded. A text search, no compile.
 */
async function liesElsewhere(
  models: HistoryModels,
  commit: string,
  { key, source }: DocumentPlace,
): Promise<boolean> {
  const [department, name] = key.slice("document:".length).split(".") as [string, string?];
  const id = name ?? department;
  const declaration = new RegExp(`\\bdocument\\s+${id}\\b`);
  for (const [path, text] of await models.readFiles(commit)) {
    if (path !== source && path.endsWith(".c4v") && declaration.test(text)) return true;
  }
  return false;
}
