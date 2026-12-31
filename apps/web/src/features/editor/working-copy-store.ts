import {
  type FileChanges,
  isWorkspaceFilePath,
  movedPathsProblem,
  type WorkspaceResponse,
  withMovedPaths,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  caseSpellings,
  type Diagnostic,
  type DocumentList,
  type FileSet,
  isDocumentPath,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
  type MovedPaths,
  movedPathsOf,
  type RenamedKeys,
  sameDocumentList,
} from "@c4visual/model";
import { APP_VERSION } from "../../lib/version";
import { newDiagramTemplate } from "../process-edit/new-diagram";
import type { WorkingCopyChange } from "../working-copy/worker/protocol";
import {
  comparable,
  documentListOf,
  isUnreadable,
  type WorkingDocument,
  type WorkingDocuments,
  withKnownTexts,
  workingDocuments,
  writtenDocument,
} from "./store-documents";

/**
 * The editor's working copy (pure): the files of the loaded commit, their current texts, the files
 * created, moved and deleted since, and the keys a rename refactoring renamed. It is the one place
 * the editor keeps unsaved work: the tree, the tabs and Monaco show it, `workingCopyChange` feeds
 * its edits into the working-copy worker (`useWorkingCopy`), and the save sends
 * `fileChanges` with `renamedKeys` and the recorded moves (`recordedMoves`) and runs the gate
 * with `movedPaths` (ADR-0021).
 */
export interface WorkingCopyStore {
  readonly ref: string;
  /** The commit the files were loaded from; `null` for an empty `main`. */
  readonly base: string | null;
  /** The loaded commit's files. */
  readonly baseFiles: FileSet;
  /** Every file with its current text, sorted by path (UTF-16 code units, as the route sends them). */
  readonly files: FileSet;
  /**
   * The loaded commit's documents (`.md`) by path, with the texts loaded so far, so a discard has them
   * again (`store-documents.ts`). Absent when the server listed none at all (an older one): the editor
   * then keeps documents out.
   */
  readonly baseDocuments?: WorkingDocuments;
  /**
   * Every document as it is now, sorted by path: with its text once that is loaded or typed. A changed
   * or moved one always has its text (`fileChanges` sends it). Absent like `baseDocuments`.
   */
  readonly documents?: WorkingDocuments;
  /**
   * Files of the loaded commit that live at another path now, from the loaded path to the current
   * one, also when the text changed as well: the tabs, `changedFiles` and the reload stash follow
   * them, and the save sends the ones that are moves of its change set (`recordedMoves`), so the
   * gate maps a moved and edited file's inherited findings too (`movedPaths`).
   */
  readonly moves: MovedPaths;
  /** Keys the rename refactoring renamed, old → new (the save's `renamedKeys`). */
  readonly renamedKeys: RenamedKeys;
  /**
   * The new files (the loaded commit lacks them) by an id of their own: `<created path>#<n>`, `n`
   * counting the files created at that path, → the file's path now, `""` once it is deleted (the
   * id is never given again). A file gets its id when it is created (`createFile`), else at its
   * first move (one restored from a draft). No save sends them (a new file is an upsert wherever
   * it is); they let `committedStore` record a file the save added and that moved after the
   * submit as a move of the new commit, also when another file had its path before. Absent when
   * there are none.
   */
  readonly newFiles?: Readonly<Record<string, string>>;
  /** Where the texts come from that nobody typed into the editor ({@link withOrigins}). */
  readonly origins?: TextOrigins;
}

/**
 * By path: what last put the file's text there other than typing, such as loading, a discard, a move or an update to a newer commit. Each has an object of
 * its own, so two that lead to the same text are two. The editor takes a text only from a new one (`EditorSession.syncFiles`): any other text that comes back to
 * it is its own, perhaps older than what stands in it by now (#1074).
 */
export type TextOrigins = ReadonlyMap<string, object>;

/** `after`, with `origin` for each text that is not the one of `before`: for every change but the editor's own. */
export function withOrigins(
  before: WorkingCopyStore | undefined,
  after: WorkingCopyStore | undefined,
  origin: object,
): WorkingCopyStore | undefined {
  if (after === undefined || after === before) return after;
  const same = before?.ref === after.ref ? before : undefined;
  const origins = new Map<string, object>();
  for (const [path, text] of editorTexts(after)) {
    const kept = same && textAt(same, path) === text ? same.origins?.get(path) : undefined;
    origins.set(path, kept ?? origin);
  }
  return { ...after, origins };
}

/** Why a path cannot be created or be the target of a move. */
export type PathProblem =
  /** Nothing typed. */
  | "empty"
  /** Not safe to write into the repository (`isSafeWorkspacePath`). */
  | "unsafe"
  /**
   * Safe, but Windows cannot check it out (`isPortableWorkspacePath`: a device name such as
   * `con` or `aux.c4v`, one of `< > " | ? *`, a dot or space at the end of a part): the save
   * would refuse it.
   */
  | "notPortable"
  /** Safe, but not a workspace file (`isWorkspaceFilePath`): the save would refuse it. */
  | "notWorkspaceFile"
  /** A file of the working copy has this path already. */
  | "exists"
  /** A file of the working copy sits below this path, or this path below a file. */
  | "folder"
  /**
   * Another file of the working copy, or one of its folders, has this name in other letter case
   * (`findCaseTwin`): Windows and macOS check out one of the two, and the save would refuse it.
   *
   */
  | "caseTwin"
  /** A move to the path the file has. */
  | "unchanged"
  /** A move of a document whose text cannot be read: there is nothing to write at the new path. */
  | "unreadable";

/** What a create or move did: the new store, or why it was refused (the store stays as it was). */
export type StoreEdit =
  | { readonly ok: true; readonly store: WorkingCopyStore }
  | { readonly ok: false; readonly problem: PathProblem };

/** How a file differs from the loaded commit (the save dialog's DATEIEN chips). */
export type FileChangeKind = "modified" | "added" | "deleted" | "moved";

export interface ChangedFile {
  /** The current path; for `deleted`, the loaded one. */
  readonly path: string;
  readonly change: FileChangeKind;
  /** `moved`: the loaded path. */
  readonly from?: string;
}

/** A new settings file, or the existing safe BPMN pool/start template; other new files start empty. */
export function newFileContent(path: string): string {
  if (path === "c4visual.json") return '{\n  "dslVersion": "0"\n}\n';
  if (path.endsWith(".bpmn")) {
    const name = path.split("/").at(-1)?.slice(0, -5) ?? "diagram";
    return newDiagramTemplate({
      id: `diagram_${name.replace(/[^A-Za-z0-9_]/g, "_")}`,
      name,
      exporterVersion: APP_VERSION,
    });
  }
  return "";
}

function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedByPath<Content>(
  entries: Iterable<readonly [string, Content]>,
): ReadonlyMap<string, Content> {
  return new Map([...entries].sort(([a], [b]) => comparePaths(a, b)));
}

export function createWorkingCopyStore(
  ref: string,
  workspace: WorkspaceResponse,
): WorkingCopyStore {
  const files = sortedByPath(workspace.files.map((file) => [file.path, file.content] as const));
  const documents = workingDocuments(workspace.documents);
  return {
    ref,
    base: workspace.commit,
    baseFiles: files,
    files,
    ...(documents === undefined ? {} : { baseDocuments: documents, documents }),
    moves: {},
    renamedKeys: {},
  };
}

/** The files and documents of one side of the store: the working copy itself, or its base. */
type Side = Pick<WorkingCopyStore, "files" | "documents">;

function baseSide(store: WorkingCopyStore): Side {
  const { baseFiles: files, baseDocuments: documents } = store;
  return documents === undefined ? { files } : { files, documents };
}

/** True when the working copy has a file or a document at `path`. */
export function hasFile(store: Side, path: string): boolean {
  return store.files.has(path) || store.documents?.has(path) === true;
}

/** True when the loaded commit has a file or a document at `path`. */
export function baseHasFile(store: WorkingCopyStore, path: string): boolean {
  return hasFile(baseSide(store), path);
}

/** Every path of the working copy, its documents' included, sorted. */
export function filePaths(store: Side): string[] {
  const paths = [...store.files.keys()];
  if (store.documents === undefined || store.documents.size === 0) return paths;
  return [...paths, ...store.documents.keys()].sort(comparePaths);
}

/** The text at `path`; `undefined` for no file there, or a document whose text is not loaded. */
export function textAt(store: Side, path: string): string | undefined {
  return store.files.get(path) ?? store.documents?.get(path)?.text;
}

/** The texts the editor shows: every file, and each document whose text is loaded. */
export function editorTexts(store: Side): FileSet {
  const loaded = [...(store.documents?.values() ?? [])].flatMap(({ path, text }) =>
    text === undefined ? [] : [[path, text] as const],
  );
  return loaded.length === 0 ? store.files : new Map([...store.files, ...loaded]);
}

/**
 * The store without the files at `gone` and with `written` (path and text), each in the map its path
 * belongs to. A map nothing changed in stays the same one.
 */
function withFiles(
  store: WorkingCopyStore,
  gone: ReadonlySet<string>,
  written: readonly (readonly [path: string, text: string])[],
): WorkingCopyStore {
  function next<Content>(
    current: ReadonlyMap<string, Content>,
    added: readonly (readonly [string, Content])[],
  ): ReadonlyMap<string, Content> {
    if (added.length === 0 && ![...gone].some((path) => current.has(path))) return current;
    return sortedByPath(new Map([...[...current].filter(([path]) => !gone.has(path)), ...added]));
  }
  const files = next(
    store.files,
    written.filter(([path]) => !isDocumentPath(path)),
  );
  if (store.documents === undefined) return { ...store, files };
  const documents = next(
    store.documents,
    written
      .filter(([path]) => isDocumentPath(path))
      .map(([path, text]) => [path, writtenDocument(path, text)] as const),
  );
  return { ...store, files, documents };
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The store with the loaded text of the document at `path`, read at `commit`: no change of the working
 * copy. The same store when the answer comes too late: another commit is loaded, or the document is
 * gone or has a text meanwhile.
 */
export function withDocumentText(
  store: WorkingCopyStore,
  commit: string,
  path: string,
  text: string,
): WorkingCopyStore {
  const document = store.documents?.get(path);
  if (store.base !== commit || document === undefined || document.text !== undefined) return store;
  if (document.id !== store.baseDocuments?.get(path)?.id) return store;
  const loaded: WorkingDocument = { ...document, text };
  return {
    ...store,
    baseDocuments: new Map(store.baseDocuments).set(path, loaded),
    documents: new Map(store.documents).set(path, loaded),
  };
}

/** `store` with the document texts `known` has loaded for the same content (another commit's). */
export function keepingTexts(
  store: WorkingCopyStore,
  known: WorkingCopyStore | undefined,
): WorkingCopyStore {
  if (store.documents === undefined || store.baseDocuments === undefined) return store;
  const from = [known?.baseDocuments, known?.documents];
  return {
    ...store,
    baseDocuments: from.reduce(withKnownTexts, store.baseDocuments),
    documents: from.reduce(withKnownTexts, store.documents),
  };
}

/**
 * {@link editFile} for what somebody typed. `origin`: the one of the text the editor showed then (`undefined`: not known). When another text has come from elsewhere
 * since, the letters went into the old one: the store stays as it is, or they would take the newer text back without a word. The editor shows that one a moment
 * later, as one edit, so undo brings the letters back.
 */
export function typedInto(
  store: WorkingCopyStore,
  path: string,
  text: string,
  origin: object | undefined,
): WorkingCopyStore {
  const isOutdated = origin !== undefined && store.origins?.get(path) !== origin;
  return isOutdated ? store : editFile(store, path, text);
}

/** The store with `text` as the content of the existing file `path`; the same store otherwise. */
export function editFile(store: WorkingCopyStore, path: string, text: string): WorkingCopyStore {
  const current = textAt(store, path);
  return current === undefined || current === text ? store : withFiles(store, NONE, [[path, text]]);
}

/**
 * Whether `path` may be created, or be where `from` moves to: a safe workspace file path that
 * Windows can check out (`notPortable`), that no file of the working copy has, that no
 * file sits below or above (git has no file and folder of one name) and that differs from every
 * other file and folder in more than letter case (`caseTwin`). `from` itself does not count, so
 * a file can be renamed to another letter case. A document may be anywhere below `catalog/` or
 * `departments/<id>/`; without the server's list of them (`documents`) none can be created, since
 * the editor could not say that one exists. Surrounding spaces are the caller's to trim. `others`: the
 * files to compare with, when the caller checks many paths (`checkFolderPath`).
 */
export function checkPath(
  store: WorkingCopyStore,
  path: string,
  from?: string,
  others?: OtherPaths,
): PathProblem | undefined {
  if (path === "") return "empty";
  if (path === from) return "unchanged";
  if (from !== undefined && isUnreadable(store.documents?.get(from))) return "unreadable";
  if (!isSafeWorkspacePath(path)) return "unsafe";
  if (!isPortableWorkspacePath(path)) return "notPortable";
  if (!isWorkspaceFilePath(path)) return "notWorkspaceFile";
  if (isDocumentPath(path) && store.documents === undefined) return "notWorkspaceFile";
  return (others ?? otherPaths(store, new Set(from === undefined ? [] : [from]))).problem(path);
}

/** The files a new path is checked against, looked at once for all new paths of a folder's move. */
interface OtherPaths {
  readonly problem: (path: string) => "exists" | "folder" | "caseTwin" | undefined;
}

/**
 * The checks against the files of the working copy without those at `leaving`. As on the server
 * (`caseTwinOf`), a `.c4v` or `.bpmn` is compared in letter case with its like, and with the documents the
 * same save writes: a README that has always stood in a folder spelled otherwise keeps nobody from
 * working beside it. A document is compared with every file.
 */
function otherPaths(store: WorkingCopyStore, leaving: ReadonlySet<string>): OtherPaths {
  const paths = filePaths(store).filter((path) => !leaving.has(path));
  const before = comparable(new Map(), store.baseDocuments);
  const now = comparable(new Map(), store.documents);
  const files = new Set(paths);
  const folders = new Set(paths.flatMap(foldersOf));
  const modelSpellings = caseSpellings(
    paths.filter((path) => !isDocumentPath(path) || now.get(path) !== before.get(path)),
  );
  const allSpellings = caseSpellings(paths);
  return {
    problem(path) {
      if (files.has(path)) return "exists";
      if (folders.has(path) || foldersOf(path).some((folder) => files.has(folder))) return "folder";
      const spellings = isDocumentPath(path) ? allSpellings : modelSpellings;
      return spellings.hasTwin(path) ? "caseTwin" : undefined;
    },
  };
}

/** The folders above `path`: `a` and `a/b` for `a/b/c.c4v`. */
function foldersOf(path: string): string[] {
  const segments = path.split("/").slice(0, -1);
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

/** A new file at `path` with `content` (default: `newFileContent`). */
export function createFile(
  store: WorkingCopyStore,
  path: string,
  content: string = newFileContent(path),
): StoreEdit {
  const problem = checkPath(store, path);
  if (problem !== undefined) return { ok: false, problem };
  const ids = new Map(Object.entries(store.newFiles ?? {}));
  ids.set(freshId(ids, path), path);
  return { ok: true, store: withNewFiles(withFiles(store, NONE, [[path, content]]), ids) };
}

/** The loaded path of the file now at `path`: itself, the origin of a move, or none (new). */
function originOf(store: WorkingCopyStore, path: string): string | undefined {
  for (const [from, to] of Object.entries(store.moves)) if (to === path) return from;
  return baseHasFile(store, path) && !Object.hasOwn(store.moves, path) ? path : undefined;
}

/** The id of the new file now at `path` (`newFiles`), if it has one. */
function newFileId(ids: ReadonlyMap<string, string>, path: string): string | undefined {
  for (const [id, at] of ids) if (at === path) return id;
  return undefined;
}

/** An id for a new file created at `path` that no file of `ids` has had: `<path>#<n>`. */
function freshId(ids: ReadonlyMap<string, string>, path: string): string {
  for (let n = 0; ; n += 1) {
    const id = `${path}#${n}`;
    if (!ids.has(id)) return id;
  }
}

/**
 * The store with an id (`newFiles`) for every new file: one restored from a draft or the reload
 * stash, or carried over by an update ("Stand geändert"), gets one now, before any save starts, so
 * a move during that save is followed. An id whose file is gone, or is no new file any more, is
 * kept as `""`.
 */
export function withNewFileIds(store: WorkingCopyStore): WorkingCopyStore {
  const ids = new Map(Object.entries(store.newFiles ?? {}));
  for (const [id, at] of ids) {
    if (at !== "" && (!hasFile(store, at) || originOf(store, at) !== undefined)) ids.set(id, "");
  }
  const known = new Set(ids.values());
  for (const path of filePaths(store)) {
    if (originOf(store, path) === undefined && !known.has(path)) ids.set(freshId(ids, path), path);
  }
  return withNewFiles(store, ids);
}

/** The store with `ids` as its `newFiles` (left out while there are none). */
function withNewFiles(store: WorkingCopyStore, ids: ReadonlyMap<string, string>): WorkingCopyStore {
  const { newFiles: _, ...rest } = store;
  return ids.size === 0 ? rest : { ...rest, newFiles: sortedRecord(ids) };
}

function withoutMoveTo(moves: MovedPaths, path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(moves).filter(([, to]) => to !== path));
}

function sortedRecord(entries: Iterable<readonly [string, string]>): Record<string, string> {
  return Object.fromEntries([...entries].sort(([a], [b]) => comparePaths(a, b)));
}

/**
 * Renames or moves the file `from` to `to`, text included. A file of the loaded commit is recorded
 * as a move from its loaded path (a move back removes the record); a new file just has another
 * path. A document's text is loaded first (`needsText`), so the save can write it at the new path.
 */
export function moveFile(store: WorkingCopyStore, from: string, to: string): StoreEdit {
  if (!hasFile(store, from)) return { ok: false, problem: "empty" };
  const problem = checkPath(store, to, from);
  if (problem !== undefined) return { ok: false, problem };
  return { ok: true, store: relocate(store, [[from, to]]) };
}

/**
 * Moves each file `from` to `to` at once, as one `moveFile` each would record it: a file of the
 * loaded commit as a move from its loaded path (a move back removes the record), a new file just
 * at another path. The targets are the callers' to check; all sources leave before any target is
 * taken, so a target may be the path of another source.
 */
function relocate(
  store: WorkingCopyStore,
  pairs: readonly (readonly [from: string, to: string])[],
): WorkingCopyStore {
  const sources = new Set(pairs.map(([from]) => from));
  const moves = new Map(Object.entries(store.moves).filter(([, to]) => !sources.has(to)));
  const known = new Map(Object.entries(store.newFiles ?? {}));
  const ids = new Map(known);
  for (const [from, to] of pairs) {
    const origin = originOf(store, from);
    if (origin !== undefined) {
      if (origin !== to) moves.set(origin, to);
      continue;
    }
    // A new file follows its id; one without (restored from a draft) gets one now.
    ids.set(newFileId(known, from) ?? freshId(ids, from), to);
  }
  const moved = withFiles(
    store,
    sources,
    pairs.map(([from, to]) => [to, loadedText(store, from)] as const),
  );
  return withNewFiles({ ...moved, moves: sortedRecord(moves) }, ids);
}

/** The text at `path`, which must be loaded: a change without one would delete the document. */
function loadedText(store: WorkingCopyStore, path: string): string {
  const text = textAt(store, path);
  if (text === undefined) throw new Error(`the text of ${path} is not loaded`);
  return text;
}

/** Deletes the file `path`; a moved file is then a deletion of its loaded path. */
export function deleteFile(store: WorkingCopyStore, path: string): WorkingCopyStore {
  if (!hasFile(store, path)) return store;
  const deleted = {
    ...withFiles(store, new Set([path]), []),
    moves: withoutMoveTo(store.moves, path),
  };
  // A deleted new file keeps its id (`""`), so no later file gets it.
  const ids = new Map(Object.entries(store.newFiles ?? {}));
  const id = newFileId(ids, path);
  if (id === undefined) return deleted;
  ids.set(id, "");
  return withNewFiles(deleted, ids);
}

/** The files of the working copy below the folder `folder` (at any depth), sorted by path. */
export function folderFiles(store: WorkingCopyStore, folder: string): string[] {
  const prefix = `${folder}/`;
  return filePaths(store).filter((path) => path.startsWith(prefix));
}

/** Why a folder cannot move to a path, and the file of the folder's new paths it is about. */
export interface FolderProblem {
  readonly problem: PathProblem;
  /**
   * The new path of the file the problem is about (not for `empty` and `unchanged`); for `unreadable`
   * its current one.
   */
  readonly path?: string;
}

/** The new paths of the folder `from`'s files when it moves to `to`, from the current paths. */
function folderTargets(
  store: WorkingCopyStore,
  from: string,
  to: string,
): [from: string, to: string][] {
  return folderFiles(store, from).map((path) => [path, `${to}${path.slice(from.length)}`]);
}

/**
 * Whether the folder `from` may move to `to`: every file below it gets the new path
 * `to/…`, checked by `checkPath` against the working copy without the folder's files, so each
 * new path is a safe workspace file path that no other file has and that no other file sits below
 * or above. The first problem, with its file; `undefined` when the move may happen.
 */
export function checkFolderPath(
  store: WorkingCopyStore,
  from: string,
  to: string,
): FolderProblem | undefined {
  if (to === "") return { problem: "empty" };
  if (to === from) return { problem: "unchanged" };
  const targets = folderTargets(store, from, to);
  if (targets.length === 0) return { problem: "empty" };
  const unreadable = targets.find(([source]) => isUnreadable(store.documents?.get(source)));
  if (unreadable !== undefined) return { problem: "unreadable", path: unreadable[0] };
  const sources = new Set(targets.map(([source]) => source));
  const others = otherPaths(store, sources);
  for (const [, target] of targets) {
    const problem = checkPath(store, target, undefined, others);
    if (problem !== undefined) return { problem, path: target };
  }
  return undefined;
}

/** What a folder move did: the new store and each file's move, or why it was refused. */
export type FolderEdit =
  | {
      readonly ok: true;
      readonly store: WorkingCopyStore;
      /** Each file's current path before and after, sorted by the old path. */
      readonly moved: readonly (readonly [from: string, to: string])[];
    }
  | { readonly ok: false; readonly problem: FolderProblem };

/**
 * Renames or moves the folder `from` to `to`: one `moveFile` per file below it, recorded
 * at once (`checkFolderPath`), so the save sends each file of the loaded commit as a move.
 */
export function moveFolder(store: WorkingCopyStore, from: string, to: string): FolderEdit {
  const problem = checkFolderPath(store, from, to);
  if (problem !== undefined) return { ok: false, problem };
  const moved = folderTargets(store, from, to);
  return { ok: true, store: relocate(store, moved), moved };
}

/** Deletes every file below the folder `folder`, each as `deleteFile` does. */
export function deleteFolder(store: WorkingCopyStore, folder: string): WorkingCopyStore {
  return folderFiles(store, folder).reduce(deleteFile, store);
}

/**
 * Adds the keys of a rename refactoring (old → new). Chains join (`a` → `b`, then `b` → `c` is
 * `a` → `c`), and a rename back to the loaded key removes the entry.
 */
export function recordRenamedKeys(store: WorkingCopyStore, renamed: RenamedKeys): WorkingCopyStore {
  if (Object.keys(renamed).length === 0) return store;
  const next = new Map<string, string>();
  const renamedNow = new Map(Object.entries(renamed));
  for (const [from, to] of Object.entries(store.renamedKeys)) {
    const target = renamedNow.get(to);
    if (target !== undefined) renamedNow.delete(to);
    const now = target ?? to;
    if (now !== from) next.set(from, now);
  }
  for (const [from, to] of renamedNow) if (from !== to && !next.has(from)) next.set(from, to);
  return { ...store, renamedKeys: sortedRecord(next) as RenamedKeys };
}

/** What `pruneRenamedKeys` needs of a compile of the working copy (a `CompileResult` fits). */
export interface CompiledWorkingCopy {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * The syntax errors (spec §15): a parser error, an unknown character, a keyword as an ID,
 * a block or a formula's parentheses nested too deep and an unreadable file (`isSyntaxError` of
 * `@c4visual/dsl`).
 * This module does not load the compiler package.
 */
const SYNTAX_ERRORS: ReadonlySet<string> = new Set([
  "C4V-SYN-001",
  "C4V-SYN-003",
  "C4V-SYN-004",
  "C4V-SYN-005",
  "C4V-SYN-006",
  "C4V-SYN-007",
]);

/**
 * The renamed keys that still hold in `compiled`, a compile of the store's current files. A rename
 * drops out when its old key is declared again: undone (Ctrl+Z), the old id typed back, or edits
 * Monaco never applied after the server answered. It also drops out when its new key is gone, but
 * only while every file parses (no syntax error, `SYNTAX_ERRORS`) and the model is not empty, so a file broken while
 * typing keeps its rename. A part's rename (`erp.pps → sap.pps`) drops out with its owner's
 * (`erp → sap`): the server accepts a part only under its owner's new key or its old owner
 * (`renamedKeysProblem`), so a part left behind would refuse the save. The same store when
 * nothing drops out.
 */
export function pruneRenamedKeys(
  store: WorkingCopyStore,
  compiled: CompiledWorkingCopy,
): WorkingCopyStore {
  const entries = Object.entries(store.renamedKeys);
  if (entries.length === 0) return store;
  const declared = (key: string) => Object.hasOwn(compiled.model.elements, key);
  const whole =
    Object.keys(compiled.model.elements).length > 0 &&
    !compiled.diagnostics.some((diagnostic) => SYNTAX_ERRORS.has(diagnostic.code));
  const dropped = new Set<string>();
  const kept: [string, string][] = [];
  // Sorted by `from` (sortedRecord), so an owner comes before its parts.
  for (const [from, to] of entries) {
    const holds = !declared(from) && (declared(to) || !whole);
    if (holds && !dropped.has(ownerKey(from))) kept.push([from, to]);
    else dropped.add(from);
  }
  if (kept.length === entries.length) return store;
  return { ...store, renamedKeys: Object.fromEntries(kept) as RenamedKeys };
}

/** The key of a path's owner (`element:erp` for `element:erp.pps`); the key itself at the top. */
function ownerKey(key: string): string {
  const dot = key.lastIndexOf(".");
  return dot > key.indexOf(":") ? key.slice(0, dot) : key;
}

/** Back to the loaded commit: its files, no moves, no renamed keys. */
export function discardChanges(store: WorkingCopyStore): WorkingCopyStore {
  return changedFiles(store).length === 0 && Object.keys(store.renamedKeys).length === 0
    ? store
    : withNewFiles(
        { ...store, ...baseSide(store), moves: {}, renamedKeys: {} },
        // The new files are gone; their ids stay taken (a save in flight may name them).
        new Map(Object.keys(store.newFiles ?? {}).map((id) => [id, ""])),
      );
}

/**
 * The change set of the working copy against the loaded commit (ADR-0021): every current file
 * that is new or whose text differs (moved files at their new path), and every loaded path that is
 * gone. Both sorted by path.
 */
export function fileChanges(store: WorkingCopyStore): FileChanges {
  const { upsert, delete: remove } = markedChanges(store).changes;
  return {
    upsert: upsert.map(({ path }) => ({ path, content: loadedText(store, path) })),
    delete: remove,
  };
}

/**
 * `fileChanges` with each document's mark in place of its text, and the loaded commit's files alike
 * (`comparable`): what the moves are found from, as the server finds them.
 */
function markedChanges(store: WorkingCopyStore): {
  readonly changes: FileChanges;
  readonly before: FileSet;
} {
  const before = comparable(store.baseFiles, store.baseDocuments);
  const after = comparable(store.files, store.documents);
  const upsert = [...after]
    .filter(([path, content]) => before.get(path) !== content)
    .map(([path, content]) => ({ path, content }))
    .sort((a, b) => comparePaths(a.path, b.path));
  const remove = [...before.keys()].filter((path) => !after.has(path)).sort(comparePaths);
  return { changes: { upsert, delete: remove }, before };
}

/**
 * The store's recorded moves that the save sends (`movedPaths` of the save bodies): every
 * entry of `moves` that is a move of the save's `fileChanges` as the server checks it
 * (`movedPathsProblem`: the loaded path deleted, the current path an upsert of a path the loaded
 * commit lacks). A move whose loaded path holds a file again (a new file there) or whose target
 * the loaded commit has is no move of the change set and stays out, as the server would refuse it.
 */
export function recordedMoves(store: WorkingCopyStore): MovedPaths {
  const { changes, before } = markedChanges(store);
  const kept = Object.entries(store.moves).filter(
    ([from, to]) => movedPathsProblem(changes, { [from]: to }, before) === undefined,
  );
  return Object.fromEntries(kept);
}

/**
 * The moves the gate (`diagnosticsDelta`) counts, loaded path → current path, as the server merges
 * them (ADR-0021 update 2026-11-12): the recorded moves the save sends (`recordedMoves`,
 * also of a file moved and edited) and the server's own `movedPathsOf` on the save's
 * `fileChanges` (a deleted path paired with a new path of identical content, also when the editor
 * recorded no move), merged by `withMovedPaths`, so client and server pair the same paths.
 */
export function movedPaths(store: WorkingCopyStore): MovedPaths {
  const { changes, before } = markedChanges(store);
  return withMovedPaths(recordedMoves(store), movedPathsOf(changes, before));
}

/** The paths a save writes or deletes, without looking at a text. */
export function changedPaths(store: WorkingCopyStore): string[] {
  const { upsert, delete: gone } = markedChanges(store).changes;
  return [...upsert.map(({ path }) => path), ...gone];
}

/** How each file differs from the loaded commit, sorted by (current) path; a move is one entry. */
export function changedFiles(store: WorkingCopyStore): ChangedFile[] {
  const changed: ChangedFile[] = [];
  const movedTo = new Set(Object.values(store.moves));
  const before = comparable(store.baseFiles, store.baseDocuments);
  const after = comparable(store.files, store.documents);
  for (const [from, to] of Object.entries(store.moves)) {
    changed.push({ path: to, change: "moved", from });
  }
  for (const [path, content] of after) {
    if (movedTo.has(path)) continue;
    const base = before.get(path);
    if (base === undefined) changed.push({ path, change: "added" });
    else if (base !== content) changed.push({ path, change: "modified" });
  }
  for (const path of before.keys()) {
    if (!after.has(path) && !Object.hasOwn(store.moves, path)) {
      changed.push({ path, change: "deleted" });
    }
  }
  return changed.sort((a, b) => comparePaths(a.path, b.path));
}

/** Current paths with unsaved changes (changed, new or moved), sorted: the tree's `●`. */
export function unsavedPaths(store: WorkingCopyStore): string[] {
  return changedFiles(store)
    .filter((file) => file.change !== "deleted")
    .map((file) => file.path);
}

/** True when the working copy differs from the loaded commit. */
export function hasChanges(store: WorkingCopyStore): boolean {
  return changedFiles(store).length > 0 || Object.keys(store.renamedKeys).length > 0;
}

/** The unsaved work of a store as plain data (the reload stash). */
export interface StoreChanges {
  readonly upsert: readonly (readonly [path: string, content: string])[];
  readonly delete: readonly string[];
  readonly moves: readonly (readonly [from: string, to: string])[];
  readonly renamedKeys: readonly (readonly [from: string, to: string])[];
}

export function storeChanges(store: WorkingCopyStore): StoreChanges {
  const changes = fileChanges(store);
  return {
    upsert: changes.upsert.map((file) => [file.path, file.content]),
    delete: changes.delete,
    moves: Object.entries(store.moves),
    renamedKeys: Object.entries(store.renamedKeys),
  };
}

/**
 * Applies stashed changes onto a freshly loaded store (the same ref and commit). Entries that do
 * not fit (a path no longer safe, a move of a file that is not there) are left out; where a move's new
 * path does not fit, the file stays at its loaded one instead of being deleted. Each new file gets its
 * id at once (`withNewFileIds`).
 */
export function withChanges(store: WorkingCopyStore, changes: StoreChanges): WorkingCopyStore {
  const rest = withFiles(store, new Set(changes.delete), []);
  const files = new Map(rest.files);
  const documents = rest.documents === undefined ? undefined : new Map(rest.documents);
  const restored = { ...rest, files, ...(documents === undefined ? {} : { documents }) };
  const refused = new Set<string>();
  for (const [path, content] of changes.upsert) {
    if (!baseHasFile(store, path) && checkPath(restored, path) !== undefined) refused.add(path);
    else if (isDocumentPath(path)) documents?.set(path, writtenDocument(path, content));
    else files.set(path, content);
  }
  for (const [from, to] of changes.moves) {
    if (!refused.has(to) || hasFile(restored, from)) continue;
    const file = store.baseFiles.get(from);
    const document = store.baseDocuments?.get(from);
    if (file !== undefined) files.set(from, file);
    if (document !== undefined) documents?.set(from, document);
  }
  const moves = changes.moves.filter(
    ([from, to]) => baseHasFile(store, from) && !hasFile(restored, from) && hasFile(restored, to),
  );
  const next: WorkingCopyStore = {
    ...store,
    files: sortedByPath(files),
    ...(documents === undefined ? {} : { documents: sortedByPath(documents) }),
    moves: sortedRecord(moves),
  };
  return withNewFileIds(
    recordRenamedKeys(next, Object.fromEntries(changes.renamedKeys) as RenamedKeys),
  );
}

/** What changed from one file set to the next, as the working-copy worker takes it. */
export function workingCopyChange(before: FileSet, after: FileSet): WorkingCopyChange | undefined {
  if (before === after) return undefined;
  const upsert: [string, string][] = [];
  for (const [path, content] of after) {
    if (before.get(path) !== content) upsert.push([path, content]);
  }
  const remove = [...before.keys()].filter((path) => !after.has(path));
  if (upsert.length === 0 && remove.length === 0) return undefined;
  return { upsert, delete: remove };
}

/**
 * What the worker does not have yet of the working copy, its files and its list of documents;
 * `undefined` when its newest compile is of exactly this working copy.
 */
export function unsentChange(
  worker: {
    readonly files: () => FileSet;
    readonly documents: () => DocumentList | undefined;
  },
  store: Side,
): WorkingCopyChange | undefined {
  const files = workingCopyChange(worker.files(), store.files);
  const documents = documentListOf(store.documents);
  if (documents === undefined || sameDocumentList(worker.documents() ?? [], documents))
    return files;
  return { ...files, documents };
}
