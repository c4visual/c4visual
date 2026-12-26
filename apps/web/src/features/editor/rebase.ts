import type { WorkspaceResponse } from "@c4visual/api-contract";
import { isDocumentPath } from "@c4visual/model";
import { comparable, type WorkingDocuments } from "./store-documents";
import {
  baseHasFile,
  createWorkingCopyStore,
  hasFile,
  keepingTexts,
  type WorkingCopyStore,
  withNewFileIds,
} from "./working-copy-store";

/**
 * Carrying the working copy over to a newer commit of its ref (the Editor designs'
 * "Stand geändert" dialog), file by file and pure. Each path is compared three ways: the loaded
 * commit (`store.baseFiles`), the working copy (`store.files`, "mine") and the ref's new head
 * ("theirs"). A file changed on one side only takes that side; a file changed on both sides to
 * different texts is a conflict, which the Expert resolves with "Meine Fassung", "Fassung aus
 * <ref>" or "Im Vergleich bearbeiten" (Monaco's diff editor). Nothing is merged inside a file. The text of
 * a document (`.md`) is compared by its content id, since most are not loaded, and one changed on both
 * sides is a choice between the two whole texts (ADR-0049).
 */

/** How a file differs on the two sides since the loaded commit (the dialog's chips). */
export type RebaseChange =
  /** Changed only in the working copy: kept ("nur bei Ihnen geändert", "bleibt"). */
  | "mine"
  /** Changed only at the new head: taken over ("nur in main geändert", "wird übernommen"). */
  | "theirs"
  /** Changed on both sides to different texts ("auf beiden Seiten geändert"). */
  | "conflict";

export interface RebaseFile {
  readonly path: string;
  readonly change: RebaseChange;
  /**
   * The working copy's text; `undefined` when the file is not (or no longer) in it. For a document a
   * stand-in that tells two texts apart (`comparable`), never the text.
   */
  readonly mine: string | undefined;
  /** The new head's text, as `mine`; `undefined` when the file is not (or no longer) there. */
  readonly theirs: string | undefined;
}

export interface RebasePlan {
  /** The loaded commit the working copy was based on. */
  readonly from: string | null;
  /** The ref's new head, the working copy's base after the update. */
  readonly to: string | null;
  /**
   * Every file that changed on at least one side, sorted by path. A file both sides changed to
   * the same text is left out: it no longer differs.
   */
  readonly files: readonly RebaseFile[];
}

/** How a conflict is resolved. */
export type Resolution =
  /** The working copy's text (or its deletion). */
  | "mine"
  /** The new head's text (or its deletion). */
  | "theirs"
  /**
   * The working copy's text, opened beside the new head's in Monaco's diff editor: what the
   * Expert takes over there becomes their text.
   */
  | "edit";

/** Resolutions per conflicting path; a path left out is unresolved. */
export type Resolutions = Readonly<Record<string, Resolution>>;

function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The new head as a working copy without changes, with the document texts already loaded. An answer
 * without a list of documents (an older server) says nothing about them: they stay as loaded.
 */
function headStore(store: WorkingCopyStore, upstream: WorkspaceResponse): WorkingCopyStore {
  const head = createWorkingCopyStore(store.ref, upstream);
  const { baseDocuments: documents } = store;
  return keepingTexts(
    head.documents === undefined && documents !== undefined
      ? { ...head, baseDocuments: documents, documents }
      : head,
    store,
  );
}

/** What the update does to each file: `store` carried over to `upstream`, the ref's new head. */
export function planRebase(store: WorkingCopyStore, upstream: WorkspaceResponse): RebasePlan {
  const head = headStore(store, upstream);
  const baseFiles = comparable(store.baseFiles, store.baseDocuments);
  const mineFiles = comparable(store.files, store.documents);
  const theirsFiles = comparable(head.files, head.documents);
  const paths = new Set([...baseFiles.keys(), ...mineFiles.keys(), ...theirsFiles.keys()]);
  const files: RebaseFile[] = [];
  for (const path of [...paths].sort(comparePaths)) {
    const base = baseFiles.get(path);
    const mine = mineFiles.get(path);
    const theirs = theirsFiles.get(path);
    const mineChanged = mine !== base;
    const theirsChanged = theirs !== base;
    if (!mineChanged && !theirsChanged) continue;
    if (mineChanged && theirsChanged && mine === theirs) continue;
    const change: RebaseChange =
      mineChanged && theirsChanged ? "conflict" : mineChanged ? "mine" : "theirs";
    files.push({ path, change, mine, theirs });
  }
  return { from: store.base, to: upstream.commit, files };
}

/** The conflicts of a plan, in path order. */
export function conflictsOf(plan: RebasePlan): readonly RebaseFile[] {
  return plan.files.filter((file) => file.change === "conflict");
}

/**
 * The resolutions a conflict offers. "Im Vergleich bearbeiten" needs a text on both sides, and a
 * `.bpmn` is never edited or merged as text (ADR-0025: a `.bpmn` changed on both sides is one
 * whole-file conflict, even when the edits do not overlap), nor is the text of a document (ADR-0049):
 * those get mine or theirs only.
 */
export function resolutionsFor(file: RebaseFile): readonly Resolution[] {
  const whole = file.path.endsWith(".bpmn") || isDocumentPath(file.path);
  const editable = !whole && file.mine !== undefined && file.theirs !== undefined;
  return editable ? ["mine", "theirs", "edit"] : ["mine", "theirs"];
}

/**
 * The resolution a conflict starts with: the comparison where it is offered (the designs'
 * default), else none, so the Expert picks a side before updating.
 */
export function defaultResolution(file: RebaseFile): Resolution | undefined {
  return resolutionsFor(file).includes("edit") ? "edit" : undefined;
}

/** The resolutions every conflict starts with (`defaultResolution`). */
export function defaultResolutions(plan: RebasePlan): Resolutions {
  const resolutions: Record<string, Resolution> = {};
  for (const file of conflictsOf(plan)) {
    const resolution = defaultResolution(file);
    if (resolution !== undefined) resolutions[file.path] = resolution;
  }
  return resolutions;
}

/** The conflicts without a resolution they offer: "Aktualisieren" waits for them. */
export function unresolvedPaths(plan: RebasePlan, resolutions: Resolutions): string[] {
  return conflictsOf(plan)
    .filter((file) => {
      const resolution = resolutions[file.path];
      return resolution === undefined || !resolutionsFor(file).includes(resolution);
    })
    .map((file) => file.path);
}

/** Puts the file `path` of `from` into `to`, or takes it out when `from` has none. */
function take<Content>(
  to: Map<string, Content>,
  from: ReadonlyMap<string, Content> | undefined,
  path: string,
): void {
  const content = from?.get(path);
  if (content === undefined) to.delete(path);
  else to.set(path, content);
}

function sorted<Content>(files: ReadonlyMap<string, Content>): ReadonlyMap<string, Content> {
  return new Map([...files].sort(([a], [b]) => comparePaths(a, b)));
}

/** The store's fields for `documents` on the new head; none when documents are kept out. */
function documentsOf(
  head: WorkingCopyStore,
  documents: WorkingDocuments,
): Pick<WorkingCopyStore, "baseDocuments" | "documents"> {
  return head.baseDocuments === undefined ? {} : { baseDocuments: head.baseDocuments, documents };
}

export interface RebaseResult {
  /** The working copy on the new head: its base and loaded files are the head's. */
  readonly store: WorkingCopyStore;
  /** The paths resolved with "Im Vergleich bearbeiten", in path order: open them side by side. */
  readonly compare: readonly string[];
}

/**
 * The working copy carried over to `upstream` with `resolutions`: the new head becomes the base,
 * each file takes the side that changed it, and each conflict its resolution. A conflict without
 * a valid resolution keeps the working copy's text, so nothing typed is lost. Moves stay recorded
 * while they still hold at the new head; renamed keys stay (the page prunes them after the next
 * compile, `pruneRenamedKeys`).
 */
export function rebaseStore(
  store: WorkingCopyStore,
  upstream: WorkspaceResponse,
  resolutions: Resolutions,
): RebaseResult {
  const plan = planRebase(store, upstream);
  const head = headStore(store, upstream);
  const files = new Map(head.files);
  const documents = new Map(head.documents);
  const compare: string[] = [];
  for (const file of plan.files) {
    let theirs = file.change === "theirs";
    if (file.change === "conflict") {
      const resolution = resolutions[file.path];
      const valid = resolution !== undefined && resolutionsFor(file).includes(resolution);
      theirs = valid && resolution === "theirs";
      if (valid && resolution === "edit") compare.push(file.path);
    }
    // The head's side is there already.
    if (theirs) continue;
    take(files, store.files, file.path);
    take(documents, store.documents, file.path);
  }
  const carried: WorkingCopyStore = {
    ...store,
    base: upstream.commit,
    baseFiles: head.baseFiles,
    files: sorted(files),
    ...documentsOf(head, sorted(documents)),
  };
  const moves: Record<string, string> = {};
  for (const [from, to] of Object.entries(store.moves)) {
    const leaves = baseHasFile(carried, from) && !hasFile(carried, from);
    if (leaves && hasFile(carried, to) && !baseHasFile(carried, to)) moves[from] = to;
  }
  return {
    // The new files keep their ids; one that is a file of the head now drops out (`withNewFileIds`).
    store: withNewFileIds({ ...carried, moves }),
    compare,
  };
}
