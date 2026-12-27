import { createHash } from "node:crypto";
import {
  type CompanyModel,
  contentIdOf,
  type ElementKey,
  elementsOfKind,
  MAX_DOCUMENT_BYTES,
} from "@c4visual/model";
import { type PathCommit, WORKSPACE_CONFIG_FILE, WorkspaceError } from "@c4visual/workspace";
import type { ModelService } from "../model/model-service.ts";
import type { RefHistory } from "./history.ts";

// The commits that changed a document, from a version back to the one that brought it (ADR-0049 §7, #558): along the ref's own line,
// under the names and in the files it had then.

/** The parts of `ModelService` a walk reads with. */
export type HistoryModels = Pick<
  ModelService,
  | "commitsChanging"
  | "commitsChangingAlong"
  | "mergeBase"
  | "readFile"
  | "readFileVersions"
  | "compileUncached"
  | "readCompiled"
>;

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

/** Where a walk gives up. */
export interface WalkLimits {
  /** Commits of a history looked at: a longer one is told as incomplete. */
  readonly commits: number;
  /** Times the walk starts again, at another file name or on the other side of a merge. */
  readonly starts: number;
  /** Versions looked at for the last one that can be read. */
  readonly unreadable: number;
  /** Commits of a line that left the first parents looked at by one git process. */
  readonly linePage: number;
}

const LIMITS: WalkLimits = { commits: 1000, starts: 200, unreadable: 500, linePage: 2000 };

/** The lines of a `.c4v` file that say which text a document has and what it describes. */
const DECLARATION_LINE = "(^|[^A-Za-z0-9_])(document|file|describes)([^A-Za-z0-9_]|$)";

/**
 * The commits that may have changed `document`, newest first, from the history's head down to the one that brought
 * it, following the renames and moves the app recorded. A history longer than `limits.commits` ends with the
 * commit that last wrote the text at hand, told as `unreadable`.
 */
export async function* documentChanges(
  models: HistoryModels,
  start: RefHistory,
  document: DocumentPlace,
  options: { readonly reader?: DocumentReader; readonly limits?: Partial<WalkLimits> } = {},
): AsyncGenerator<DocumentChange, void> {
  const { reader = new DocumentReader(models) } = options;
  const limits = { ...LIMITS, ...options.limits };
  let history = start;
  let place = document;
  let from: string | undefined = history.head;
  let last = history.head;
  let looked = 0;
  for (
    let starts = 0;
    from !== undefined && looked < limits.commits && starts < limits.starts;
    starts++
  ) {
    const page = await candidates(models, history, from, place, limits.linePage);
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
        ({ parent, before } = await lastReadable(reader, history, index, place, limits.unreadable));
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
  const [text] = (await changing(models, history, index, files, null, 1, limits.linePage)).found;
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
  most: number,
): Promise<{ parent: string | null; before: DocumentPlace | null }> {
  for (let at = index + 2; at < index + 2 + most; at += PAGE / 2) {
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

/** The commits of the history's line from `from` on that changed one of `paths`, newest first. */
async function changing(
  models: HistoryModels,
  history: RefHistory,
  from: number,
  paths: readonly string[],
  pattern: string | null,
  limit: number,
  linePage = LIMITS.linePage,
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
  const line = history.line.slice(from, from + linePage + 1);
  const found = await models.commitsChangingAlong(line, paths, pattern);
  const whole = line.length <= linePage;
  return ended(
    found.slice(0, limit).map((commit) => {
      const parents = history.parentsOf(commit.commit);
      return { ...commit, parents, parent: parents[0] ?? null };
    }),
    whole ? Number.POSITIVE_INFINITY : from + linePage - 1,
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
  linePage: number,
): Promise<{ commits: Candidate[]; next: number | undefined }> {
  const start = history.indexOf(from) ?? 0;
  const lists = await Promise.all([
    changing(
      models,
      history,
      start,
      place.file === undefined ? [] : [place.file],
      null,
      PAGE,
      linePage,
    ),
    changing(models, history, start, [place.source], DECLARATION_LINE, PAGE, linePage),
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
