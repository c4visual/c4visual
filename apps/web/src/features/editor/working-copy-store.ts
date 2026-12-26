import {
  type FileChanges,
  isWorkspaceFilePath,
  movedPathsProblem,
  type WorkspaceResponse,
  withMovedPaths,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type Diagnostic,
  type FileSet,
  findCaseTwin,
  isDocumentPath,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
  type MovedPaths,
  movedPathsOf,
  type RenamedKeys,
} from "@c4visual/model";
import { APP_VERSION } from "../../lib/version";
import { newDiagramTemplate } from "../process-edit/new-diagram";
import type { WorkingCopyChange } from "../working-copy/worker/protocol";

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
  | "unchanged";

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

function sortedFiles(entries: Iterable<readonly [string, string]>): FileSet {
  return new Map([...entries].sort(([a], [b]) => comparePaths(a, b)));
}

export function createWorkingCopyStore(
  ref: string,
  workspace: WorkspaceResponse,
): WorkingCopyStore {
  const files = sortedFiles(workspace.files.map((file) => [file.path, file.content] as const));
  return { ref, base: workspace.commit, baseFiles: files, files, moves: {}, renamedKeys: {} };
}

/** The store with `text` as the content of the existing file `path`; the same store otherwise. */
export function editFile(store: WorkingCopyStore, path: string, text: string): WorkingCopyStore {
  if (!store.files.has(path) || store.files.get(path) === text) return store;
  const files = new Map(store.files);
  files.set(path, text);
  return { ...store, files };
}

/**
 * Whether `path` may be created, or be where `from` moves to: a safe workspace file path that
 * Windows can check out (`notPortable`), that no file of the working copy has, that no
 * file sits below or above (git has no file and folder of one name) and that differs from every
 * other file and folder in more than letter case (`caseTwin`). `from` itself does not count, so
 * a file can be renamed to another letter case. Surrounding spaces are the caller's to trim.
 */
export function checkPath(
  store: WorkingCopyStore,
  path: string,
  from?: string,
): PathProblem | undefined {
  if (path === "") return "empty";
  if (path === from) return "unchanged";
  if (!isSafeWorkspacePath(path)) return "unsafe";
  if (!isPortableWorkspacePath(path)) return "notPortable";
  // The editor does not list the texts of documents yet (#555), so it could not say that one exists.
  if (!isWorkspaceFilePath(path) || isDocumentPath(path)) return "notWorkspaceFile";
  if (store.files.has(path)) return "exists";
  const others: string[] = [];
  for (const existing of store.files.keys()) {
    if (existing === from) continue;
    if (existing.startsWith(`${path}/`) || path.startsWith(`${existing}/`)) return "folder";
    others.push(existing);
  }
  others.push(path);
  return findCaseTwin([path], others) === undefined ? undefined : "caseTwin";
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
  const files = sortedFiles([...store.files, [path, content]]);
  return { ok: true, store: withNewFiles({ ...store, files }, ids) };
}

/** The loaded path of the file now at `path`: itself, the origin of a move, or none (new). */
function originOf(store: WorkingCopyStore, path: string): string | undefined {
  for (const [from, to] of Object.entries(store.moves)) if (to === path) return from;
  return store.baseFiles.has(path) && !Object.hasOwn(store.moves, path) ? path : undefined;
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
    if (at !== "" && (!store.files.has(at) || originOf(store, at) !== undefined)) ids.set(id, "");
  }
  const known = new Set(ids.values());
  for (const path of store.files.keys()) {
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
 * path.
 */
export function moveFile(store: WorkingCopyStore, from: string, to: string): StoreEdit {
  if (!store.files.has(from)) return { ok: false, problem: "empty" };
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
  const files = sortedFiles([
    ...[...store.files].filter(([path]) => !sources.has(path)),
    ...pairs.map(([from, to]) => [to, store.files.get(from) as string] as const),
  ]);
  return withNewFiles({ ...store, files, moves: sortedRecord(moves) }, ids);
}

/** Deletes the file `path`; a moved file is then a deletion of its loaded path. */
export function deleteFile(store: WorkingCopyStore, path: string): WorkingCopyStore {
  if (!store.files.has(path)) return store;
  const files = new Map([...store.files].filter(([existing]) => existing !== path));
  const deleted = { ...store, files, moves: withoutMoveTo(store.moves, path) };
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
  return [...store.files.keys()].filter((path) => path.startsWith(prefix));
}

/** Why a folder cannot move to a path, and the file of the folder's new paths it is about. */
export interface FolderProblem {
  readonly problem: PathProblem;
  /** The new path of the file the problem is about (not for `empty` and `unchanged`). */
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
  const sources = new Set(targets.map(([source]) => source));
  const rest: WorkingCopyStore = {
    ...store,
    files: new Map([...store.files].filter(([path]) => !sources.has(path))),
  };
  for (const [, target] of targets) {
    const problem = checkPath(rest, target);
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
        { ...store, files: store.baseFiles, moves: {}, renamedKeys: {} },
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
  const upsert = [...store.files]
    .filter(([path, content]) => store.baseFiles.get(path) !== content)
    .map(([path, content]) => ({ path, content }));
  const remove = [...store.baseFiles.keys()].filter((path) => !store.files.has(path));
  return { upsert, delete: remove };
}

/**
 * The store's recorded moves that the save sends (`movedPaths` of the save bodies): every
 * entry of `moves` that is a move of the save's `fileChanges` as the server checks it
 * (`movedPathsProblem`: the loaded path deleted, the current path an upsert of a path the loaded
 * commit lacks). A move whose loaded path holds a file again (a new file there) or whose target
 * the loaded commit has is no move of the change set and stays out, as the server would refuse it.
 */
export function recordedMoves(store: WorkingCopyStore): MovedPaths {
  const changes = fileChanges(store);
  const kept = Object.entries(store.moves).filter(
    ([from, to]) => movedPathsProblem(changes, { [from]: to }, store.baseFiles) === undefined,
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
  return withMovedPaths(recordedMoves(store), movedPathsOf(fileChanges(store), store.baseFiles));
}

/** How each file differs from the loaded commit, sorted by (current) path; a move is one entry. */
export function changedFiles(store: WorkingCopyStore): ChangedFile[] {
  const changed: ChangedFile[] = [];
  const movedTo = new Set(Object.values(store.moves));
  for (const [from, to] of Object.entries(store.moves)) {
    changed.push({ path: to, change: "moved", from });
  }
  for (const [path, content] of store.files) {
    if (movedTo.has(path)) continue;
    const base = store.baseFiles.get(path);
    if (base === undefined) changed.push({ path, change: "added" });
    else if (base !== content) changed.push({ path, change: "modified" });
  }
  for (const path of store.baseFiles.keys()) {
    if (!store.files.has(path) && !Object.hasOwn(store.moves, path)) {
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
 * not fit (a path no longer safe, a move of a file that is not there) are left out. Each new file
 * gets its id at once (`withNewFileIds`).
 */
export function withChanges(store: WorkingCopyStore, changes: StoreChanges): WorkingCopyStore {
  const files = new Map(store.files);
  for (const path of changes.delete) files.delete(path);
  for (const [path, content] of changes.upsert) {
    if (store.baseFiles.has(path) || checkPath({ ...store, files }, path) === undefined) {
      files.set(path, content);
    }
  }
  const moves = changes.moves.filter(
    ([from, to]) => store.baseFiles.has(from) && !files.has(from) && files.has(to),
  );
  const next: WorkingCopyStore = {
    ...store,
    files: sortedFiles(files),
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
