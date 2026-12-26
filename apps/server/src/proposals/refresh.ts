import {
  type ConflictFileType,
  type ConflictResolution,
  type ElementChanges,
  type FileChanges,
  type FileChangesLimits,
  hasConflictMarkers,
  type InvalidChangesReason,
  type InvalidResolutionDetails,
  type InvalidResolutionReason,
  MAX_CONFLICT_TEXT_BYTES,
  MAX_EDITABLE_FILES,
  type MergeConflictDetails,
  type PayloadTooLargeDetails,
  type ProposalConflict,
  type ProposalConflicts,
  type RefreshEditableFile,
  type RefreshPreview,
} from "@c4visual/api-contract";
import { isDocumentPath, type RenamedKeys } from "@c4visual/model";
import {
  type ChangedPath,
  type GitWorkspace,
  isDocumentFile,
  isWorkspaceFile,
  type MergeResolution,
  type MergeStage,
  type MergeTreeResult,
  WorkspaceError,
} from "@c4visual/workspace";
import { ApiProblem } from "../errors.ts";
import type { CompiledFiles, ModelService } from "../model/model-service.ts";
import { previewNames } from "../model/preview-names.ts";
import type { WriteGate } from "../write/gate.ts";
import {
  type AppCommits,
  changesBetween,
  isWholeFile,
  mergeOf,
  proposalRenamedKeys,
} from "./review.ts";

// The refresh of a proposal (ADR-0023 "Refresh and scope"): the target head merged into the
// proposal (`mergeTree(head, targetHead)`: the proposal is `ours`, the first parent). An Expert
// resolves conflicts per file: take the proposal's side, the target's, or an edited text; markers
// are never committed, and a `.bpmn` (ADR-0025) or the text of a document (ADR-0049) only takes a side. An edited text may also name a
// file the merge does not conflict on (an edit of the merge result, ADR-0023 update 2026-11-16): a
// workspace text file of the merged tree other than a `.bpmn`.
//
// The ref-level core at the end of this file (`planRefreshMerge`, `refreshPreviewOf`,
// `refreshConflicts`) works on two heads and the commits the app wrote on
// the refreshed branch, not on a proposal row: `ProposalService` refreshes a proposal with it,
// and a scenario's refresh from main reuses its conflict handling and its gate. The
// "proposal" of the conflict texts and resolutions (`take: "proposal"`,
// `ProposalConflict.proposal`) is the refreshed branch, `ours`; the "target" the head brought in,
// `theirs`.

function invalidResolution(reason: InvalidResolutionReason, path: string): ApiProblem {
  const details: InvalidResolutionDetails = { reason, path };
  return new ApiProblem("invalid_resolution", `Resolution refused (${reason}): ${path}`, details);
}

/** An Expert's checked resolutions, as git applies them. */
export interface CheckedResolutions {
  /** One resolution per conflicted path, for `GitWorkspace.commitMerge`. */
  readonly resolutions: ReadonlyMap<string, MergeResolution>;
  /**
   * The edited texts of non-conflicted paths, LF, for `GitWorkspace.commitMerge`'s
   * `edits`: each still to be found as a text file of the merged tree ({@link checkEditedFiles}).
   */
  readonly edits: ReadonlyMap<string, string>;
  /** UTF-8 bytes of the edited texts, of conflicts and of edits. */
  readonly bytes: number;
}

/**
 * Checks an Expert's resolutions against the conflicts of `merge` (`mergeTree(head, targetHead)`)
 * and turns them into git's resolutions: `take: "proposal"` is `ours`, `"target"` `theirs`, an
 * edited text is stored with LF line endings. Reads nothing, so a refusal costs no compile.
 *
 * An edited text for a path that does not conflict is an edit of the merge result: it
 * goes to `edits` when the path is a workspace file, and {@link checkEditedFiles} then checks that
 * the merged tree holds a text file there.
 *
 * @throws ApiProblem `invalid_resolution`: in the order given, a path resolved twice
 * (`duplicate-path`), a side taken of one that does not conflict (`not-conflicted`; every path
 * of a clean merge), an edited `.bpmn` (`whole-file`), an edited text for a non-conflicted path
 * outside the workspace files (`not-in-merge`), a text with conflict markers
 * (`conflict-markers`) or one that is not well-formed Unicode (`not-unicode`: a lone surrogate,
 * which UTF-8 would store as U+FFFD, as `checkFileChanges` refuses it); then the first conflicted
 * path without a resolution (`unresolved`)
 */
export function checkResolutions(
  merge: MergeTreeResult,
  given: readonly ConflictResolution[],
): CheckedResolutions {
  const conflicts = merge.status === "conflicted" ? merge.conflicts : [];
  const conflicted = new Set(conflicts.map((conflict) => conflict.path));
  const resolutions = new Map<string, MergeResolution>();
  const edits = new Map<string, string>();
  let bytes = 0;
  for (const resolution of given) {
    const { path } = resolution;
    if (resolutions.has(path) || edits.has(path)) throw invalidResolution("duplicate-path", path);
    const isConflicted = conflicted.has(path);
    if ("take" in resolution) {
      if (!isConflicted) throw invalidResolution("not-conflicted", path);
      resolutions.set(path, { take: resolution.take === "proposal" ? "ours" : "theirs" });
      continue;
    }
    if (isWholeFile(path)) throw invalidResolution("whole-file", path);
    if (!isConflicted && !isWorkspaceFile(path)) throw invalidResolution("not-in-merge", path);
    const content = resolution.content.replaceAll("\r\n", "\n");
    if (hasConflictMarkers(content)) throw invalidResolution("conflict-markers", path);
    if (!content.isWellFormed()) throw invalidResolution("not-unicode", path);
    bytes += Buffer.byteLength(content, "utf8");
    if (isConflicted) resolutions.set(path, { content });
    else edits.set(path, content);
  }
  for (const conflict of conflicts) {
    if (!resolutions.has(conflict.path)) throw invalidResolution("unresolved", conflict.path);
  }
  return { resolutions, edits, bytes };
}

/**
 * The blob ids {@link checkEditedFiles} reads: the merged tree's regular file at each edited path
 * (`merged`, `GitWorkspace.readTreeEntries` of the merged tree at the edits' paths).
 */
export function mergedBlobs(merged: ReadonlyMap<string, MergeStage>): string[] {
  return [...merged.values()]
    .filter((stage) => TEXT_MODES.has(stage.mode))
    .map((stage) => stage.oid);
}

/**
 * Refuses an edit of a non-conflicted path where the merged tree holds no text file: no
 * entry (deleted on a side, or never there), a symlink or a submodule, or a blob that is not UTF-8
 * (a binary file). `merged` is the merged tree's entries at the edits' paths, `blobs` their texts
 * ({@link mergedBlobs}). An edit never creates, deletes or moves a file.
 *
 * @throws ApiProblem `invalid_resolution` `not-in-merge` for the first such path, in the edits'
 * order
 */
export function checkEditedFiles(
  edits: ReadonlyMap<string, string>,
  merged: ReadonlyMap<string, MergeStage>,
  blobs: BlobTexts,
): void {
  for (const path of edits.keys()) {
    if (stageText(merged.get(path), blobs) === null) throw invalidResolution("not-in-merge", path);
  }
}

/** The texts of blobs by id, as `GitWorkspace.readBlobs` reads them (`null`: not UTF-8). */
export type BlobTexts = ReadonlyMap<string, string | null>;

/** File modes whose blob is a file's text: a regular file, executable or not (no symlink). */
const TEXT_MODES = new Set(["100644", "100755"]);

/** The stage of `merge`'s conflict at `path` that a `take` resolution names. */
function takenStage(
  merge: MergeTreeResult,
  path: string,
  take: "ours" | "theirs",
): MergeStage | undefined {
  if (merge.status !== "conflicted") return undefined;
  return merge.conflicts.find((conflict) => conflict.path === path)?.stages[take];
}

/**
 * The blob ids {@link resolvedFiles} reads: the taken side's stage of each workspace path a
 * resolution takes a side of.
 */
export function takenBlobs(
  merge: MergeTreeResult,
  resolutions: ReadonlyMap<string, MergeResolution>,
): string[] {
  const ids: string[] = [];
  for (const [path, resolution] of resolutions) {
    if (!isWorkspaceFile(path) || !("take" in resolution)) continue;
    const stage = takenStage(merge, path, resolution.take);
    if (stage !== undefined && TEXT_MODES.has(stage.mode)) ids.push(stage.oid);
  }
  return ids;
}

/**
 * The texts of documents a resolution takes a side of, by path: the blob of that side, `null` where
 * it has no file. For the compile (`ModelService.compileResolved`), which reads their content ids:
 * a side whose text cannot be read (not UTF-8, from before spec 1.6) is taken as it is.
 */
export function resolvedDocuments(
  merge: MergeTreeResult,
  resolutions: ReadonlyMap<string, MergeResolution>,
): Map<string, string | null> {
  const documents = new Map<string, string | null>();
  for (const [path, resolution] of resolutions) {
    if (!isDocumentPath(path) || !("take" in resolution)) continue;
    const stage = takenStage(merge, path, resolution.take);
    documents.set(path, stage !== undefined && TEXT_MODES.has(stage.mode) ? stage.oid : null);
  }
  return documents;
}

/**
 * The blob ids {@link checkEditedSides} reads: the proposal's and the target's stage of each path
 * a resolution edits, where that stage is a regular file (a symlink has no blob text to read).
 */
export function editedBlobs(
  merge: MergeTreeResult,
  resolutions: ReadonlyMap<string, MergeResolution>,
): string[] {
  if (merge.status !== "conflicted") return [];
  const ids: string[] = [];
  for (const { path, stages } of merge.conflicts) {
    if (!("content" in (resolutions.get(path) ?? {}))) continue;
    for (const stage of [stages.ours, stages.theirs]) {
      if (stage !== undefined && TEXT_MODES.has(stage.mode)) ids.push(stage.oid);
    }
  }
  return ids;
}

/**
 * Refuses an edited text for a path where the proposal or the target has no text: a
 * binary file or a symlink (`fileType` of its stage and its text in `blobs`, read by
 * {@link editedBlobs}), which the text would replace; such a path is resolved by taking a side,
 * as the dialog offers it. Only history written outside the app's channels holds such a file
 * (ADR-0024 refuses both on every push).
 *
 * @throws ApiProblem `invalid_resolution` `not-text` for the first such path, in the conflicts'
 * order
 */
export function checkEditedSides(
  merge: MergeTreeResult,
  resolutions: ReadonlyMap<string, MergeResolution>,
  blobs: BlobTexts,
): void {
  if (merge.status !== "conflicted") return;
  for (const { path, stages } of merge.conflicts) {
    if (!("content" in (resolutions.get(path) ?? {}))) continue;
    for (const stage of [stages.ours, stages.theirs]) {
      const type = fileType(stage, stageText(stage, blobs));
      if (type === "binary" || type === "symlink") throw invalidResolution("not-text", path);
    }
  }
}

/**
 * The workspace files that checked resolutions write over the merged tree, for the compile
 * (`ModelService.compileResolved`): an edited text of a conflict or of an edit of the merge result
 * (`edits`; without a BOM, as git reads it back), or the
 * taken side's stage blob from `blobs` (`takenBlobs`, read by oid: a renamed path has its text),
 * deleted where that side has none, or no regular file (a symlink, as `readTree` skips it). Paths
 * outside the workspace are not compiled and left out.
 *
 * @throws WorkspaceError `invalid-encoding` for a taken text that is not UTF-8 (as `readTree`
 * refuses it), `git-failed` for a taken blob `blobs` lacks
 */
export function resolvedFiles(
  merge: MergeTreeResult,
  resolutions: ReadonlyMap<string, MergeResolution>,
  blobs: BlobTexts,
  edits: ReadonlyMap<string, string> = new Map(),
): FileChanges {
  const upsert: { path: string; content: string }[] = [];
  const deleted: string[] = [];
  for (const [path, content] of edits) upsert.push({ path, content: withoutBom(content) });
  for (const [path, resolution] of resolutions) {
    if (!isWorkspaceFile(path)) continue;
    let content: string | undefined;
    if ("content" in resolution) {
      content = withoutBom(resolution.content);
    } else if ("take" in resolution) {
      const stage = takenStage(merge, path, resolution.take);
      if (stage !== undefined && TEXT_MODES.has(stage.mode)) {
        content = takenText(stage, path, blobs);
      }
    }
    if (content === undefined) deleted.push(path);
    else upsert.push({ path, content });
  }
  return { upsert, delete: deleted };
}

function takenText(stage: MergeStage, path: string, blobs: BlobTexts): string {
  const text = blobs.get(stage.oid);
  if (text === undefined) {
    throw new WorkspaceError("git-failed", `Missing blob ${stage.oid} for ${path}`, { path });
  }
  if (text === null) {
    throw new WorkspaceError("invalid-encoding", `${path} is not valid UTF-8`, { path });
  }
  return text;
}

function withoutBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The target side of a refresh gate: the target head's compile and the keys mapped from it. */
export interface RefreshTarget {
  /** The target head's compile. */
  readonly compiled: CompiledFiles;
  /**
   * The proposal's renamed keys from the target head to the merge result: `proposalRenamedKeys`
   * of `mergeBase..head` (the app's commits only, checked against both compiles), as the
   * review and the merge map them.
   */
  readonly renamedKeys: RenamedKeys;
}

/**
 * The "no new errors" gate of a refresh (ADR-0021): the merge brings the target's findings into
 * the proposal, so an error blocks only when neither side has it, i.e. when it is introduced
 * against the proposal head and against the target head (moved paths mapped on each side, and on
 * the target side the proposal's renamed keys: an error the target has on an element the
 * proposal renames is the target's, not new). The delta is the proposal head's: what the refresh
 * changes on the proposal. The target side (its compile, the trailers and the app's commits) is
 * loaded only when the result has errors the head lacks.
 *
 * The head side maps no renamed keys: the app's own commits on the target cannot be told from a
 * push's for every commit (ADR-0021, ADR-0024; `app_commits` keeps them, older commits only while
 * their audit event was kept). An error the target has on an element the target renamed is in the
 * target's compile under its new key and never blocks. An error the head already carries (e.g. from
 * a push, ADR-0021) on an element the target renamed counts as new on both sides and blocks the
 * refresh; the merge refuses such an error anyway.
 *
 * This stays so on purpose (the cheap safe default): no trusted record of the app's commits on
 * the target is kept for the head
 * side. A commit table in PostgreSQL would be app data about git history that a restore brings
 * back only partly (invariant 1, ADR-0004), and nothing unsafe lands without it, since the merge
 * refuses the error. The cost: such a refresh is refused, and its delta shows a finding on an
 * element the target renamed as resolved on the old key and introduced on the new one.
 */
export async function refreshGate(
  head: CompiledFiles,
  result: CompiledFiles,
  target: () => Promise<RefreshTarget>,
): Promise<WriteGate> {
  const onHead = changesBetween(head, result).gate;
  if (onHead.passes) return onHead;
  const { compiled, renamedKeys } = await target();
  const onTarget = new Set(changesBetween(compiled, result, renamedKeys).gate.introducedErrors);
  // `diagnosticsDelta` returns the result's own findings, so both lists share their objects.
  const introducedErrors = onHead.introducedErrors.filter((finding) => onTarget.has(finding));
  return { delta: onHead.delta, introducedErrors, passes: introducedErrors.length === 0 };
}

/**
 * The conflicted paths whose merged text {@link conflictTexts} shows (`marked`): all but the
 * whole-file ones (`.bpmn`, ADR-0025), whose merged tree holds git's merge, not markers.
 */
export function markedPaths(merge: MergeTreeResult): string[] {
  if (merge.status !== "conflicted") return [];
  return merge.conflicts.map((conflict) => conflict.path).filter((path) => !isWholeFile(path));
}

/**
 * The blob ids {@link conflictTexts} reads: every stage of every conflict and the merged tree's
 * file at each of {@link markedPaths} (`merged`, `GitWorkspace.readTreeEntries` of the merged
 * tree).
 */
export function conflictBlobs(
  merge: MergeTreeResult,
  merged: ReadonlyMap<string, MergeStage>,
): string[] {
  if (merge.status !== "conflicted") return [];
  const stages = merge.conflicts.flatMap(({ stages: { base, ours, theirs } }) => [
    base,
    ours,
    theirs,
  ]);
  return [...stages, ...merged.values()]
    .filter((stage): stage is MergeStage => stage !== undefined && TEXT_MODES.has(stage.mode))
    .map((stage) => stage.oid);
}

/**
 * The conflicts of a refresh merge with the texts to resolve them from, read by blob id from
 * `blobs` (`conflictBlobs`), so any path has them, also one outside the workspace layout (a
 * README) or a rename's or a file/directory conflict's (whose sides have other paths in the
 * commits): the merge base's, the proposal's and the target's stage, and git's merge with
 * conflict markers (`marked`, the file at the path in `merged`, the merged tree's entries), `null`
 * for a whole-file conflict. A side's text is `null` where that side has no file there, no
 * regular file (a symlink), no UTF-8 text (a binary file) or a blob in `large` (above
 * `MAX_CONFLICT_TEXT_BYTES`, not read), and every text side is `large` where git's marked
 * merge is in `large` (no markers to edit from); such a path is resolved by taking a side. `files`
 * says which (`fileType`), so the dialog does not call a kept binary file or symlink a
 * deletion.
 */
export function conflictTexts(
  merge: MergeTreeResult,
  texts: {
    readonly merged: ReadonlyMap<string, MergeStage>;
    readonly blobs: BlobTexts;
    readonly large?: ReadonlySet<string>;
  },
): ProposalConflict[] {
  if (merge.status !== "conflicted") return [];
  const large = texts.large ?? new Set<string>();
  const textOf = (stage: MergeStage | undefined) => stageText(stage, texts.blobs);
  const typeOf = (stage: MergeStage | undefined, text: string | null) =>
    fileType(stage, text, stage !== undefined && large.has(stage.oid));
  return merge.conflicts.map(({ path, kind, stages }) => {
    const wholeFile = isWholeFile(path);
    const mergedStage = wholeFile ? undefined : texts.merged.get(path);
    // git's marked merge above the limit makes the whole path too large to show, also where each
    // side is not: an edit started without markers would drop a side's changes.
    const markedLarge = mergedStage !== undefined && large.has(mergedStage.oid);
    const side = (stage: MergeStage | undefined) => {
      const text = textOf(stage);
      const type = typeOf(stage, text);
      return markedLarge && type === "text"
        ? { text: null, type: "large" as const }
        : { text, type };
    };
    const base = side(stages.base);
    const proposal = side(stages.ours);
    const target = side(stages.theirs);
    return {
      path,
      kind,
      wholeFile,
      base: base.text,
      proposal: proposal.text,
      target: target.text,
      files: { base: base.type, proposal: proposal.type, target: target.type },
      marked: textOf(mergedStage),
    };
  });
}

/**
 * A stage's text from `blobs`: `null` without a stage, for an entry that is no regular file (a
 * symlink) and for a blob that is not UTF-8 (or was not read).
 */
function stageText(stage: MergeStage | undefined, blobs: BlobTexts): string | null {
  return stage !== undefined && TEXT_MODES.has(stage.mode) ? (blobs.get(stage.oid) ?? null) : null;
}

/**
 * The blobs of `ids` whose text the conflicts do not show: those larger than `limit`
 * bytes by `sizes` (`GitWorkspace.blobSizes`).
 */
export function largeBlobs(
  ids: readonly string[],
  sizes: ReadonlyMap<string, number>,
  limit = MAX_CONFLICT_TEXT_BYTES,
): Set<string> {
  return new Set(ids.filter((id) => (sizes.get(id) ?? 0) > limit));
}

/** Mode of a symbolic link in a git tree. */
const SYMLINK_MODE = "120000";

/**
 * What a side has at a conflicted path (`ConflictFileType`), from its stage and its text
 * (`conflictTexts`' `textOf`): no stage is no file; a symlink is one by its mode; a regular file
 * whose blob was too large to read (`large`, above `MAX_CONFLICT_TEXT_BYTES`) is large; a
 * regular file without a UTF-8 text is binary, as is any other entry without a text (a submodule,
 * which a push never brings, ADR-0024). Taking a binary, symlink or large side writes its stage
 * as it is (`commitMerge`), so it is kept.
 */
export function fileType(
  stage: MergeStage | undefined,
  text: string | null,
  large = false,
): ConflictFileType {
  if (stage === undefined) return "none";
  if (stage.mode === SYMLINK_MODE) return "symlink";
  if (large && TEXT_MODES.has(stage.mode)) return "large";
  return text === null ? "binary" : "text";
}

/** Which side changed which workspace file since the merge base (`ProposalConflicts`). */
export interface FileSides {
  /** Only the proposal changed them: they stay ("nur im Vorschlag geändert", bleibt). */
  readonly proposalOnly: string[];
  /** Both changed them and git merges them ("auf beiden Seiten geändert", wird zusammengeführt). */
  readonly bothChanged: string[];
  /** Only the target changed them: the refresh takes its version ("nur in main geändert"). */
  readonly targetOnly: string[];
}

/**
 * The workspace files each side changed since the merge base, each list sorted by path (the
 * order of `changedPaths`): a file both changed is a conflict (`conflicted`, listed by
 * `ProposalConflicts.conflicts` and here in no list) or merges cleanly (`bothChanged`).
 */
export function fileSides(
  proposal: readonly ChangedPath[],
  target: readonly ChangedPath[],
  conflicted: Iterable<string> = [],
): FileSides {
  const skipped = new Set(conflicted);
  const own = workspacePaths(proposal).filter((path) => !skipped.has(path));
  const theirs = workspacePaths(target).filter((path) => !skipped.has(path));
  const ownSet = new Set(own);
  const theirSet = new Set(theirs);
  return {
    proposalOnly: own.filter((path) => !theirSet.has(path)),
    bothChanged: own.filter((path) => theirSet.has(path)),
    targetOnly: theirs.filter((path) => !ownSet.has(path)),
  };
}

function workspacePaths(changed: readonly ChangedPath[]): string[] {
  return changed
    .map((entry) => entry.path)
    .filter((path) => isWorkspaceFile(path) || isDocumentFile(path));
}

/** What the refresh core reads and compiles with. */
export interface RefreshDependencies {
  readonly workspace: GitWorkspace;
  /** The compiles of both heads and of the merge result (cached by commit or by both heads). */
  readonly models: Pick<ModelService, "readCompiled" | "compileTree" | "compileResolved">;
  /** The change-set limits: the edited texts of the resolutions hold at most `maxBytes`. */
  readonly limits: FileChangesLimits;
}

/** The two heads of a refresh, both checked by the caller (compare-and-swap, ADR-0023). */
export interface RefreshHeads {
  /** The head of the branch refreshed (`ours`, the merge's first parent). */
  readonly head: string;
  /** The head brought in (`theirs`, the second parent): a proposal's target, a scenario's main. */
  readonly targetHead: string;
}

export interface PlanRefreshMergeInput extends RefreshHeads {
  /** How the refusals name the two sides, e.g. `#12` and `main`. */
  readonly names: { readonly branch: string; readonly target: string };
  /** An Expert's resolutions; with none, a conflicted merge is refused (`merge_conflict`). */
  readonly resolutions?: readonly ConflictResolution[];
  /**
   * The commits the app wrote on the branch (`appCommitsOf` for a proposal): their renamed keys
   * count on the target side of the gate. Called only for a gate the head alone does not pass.
   */
  readonly appCommits: () => Promise<AppCommits>;
  /**
   * The caller's checks once the merge base is known, before the core refuses anything (a
   * proposal's scope: `authorizeChange` `propose` on `changedPaths(mergeBase, head)`).
   */
  readonly beforeMerge?: (mergeBase: string | null) => Promise<void>;
  /**
   * The caller's rights on the non-conflicted paths the resolutions edit (ADR-0023 update
   * 2026-11-16; `authorizeChange` with those paths, `forbidden` otherwise): called once the
   * resolutions are checked, only when they edit such a path.
   */
  readonly authorizeEdits?: (paths: readonly string[]) => void;
}

/** A refresh up to its write ({@link planRefreshMerge}). */
export interface PlannedRefreshMerge extends RefreshHeads {
  /** The best common ancestor of the two heads. */
  readonly mergeBase: string;
  /** `mergeTree(head, targetHead)`, `.bpmn` files whole. */
  readonly merge: MergeTreeResult;
  /**
   * git's resolutions of the conflicts; `undefined` without resolutions (a clean merge), empty
   * for a clean merge whose resolutions only edit files.
   */
  readonly resolutions: ReadonlyMap<string, MergeResolution> | undefined;
  /** The edited texts of non-conflicted files of the merge result; empty without. */
  readonly edits: ReadonlyMap<string, string>;
  /** The head's compile. */
  readonly headSide: CompiledFiles;
  /**
   * The target head's compile, when the gate read it (only for a result the head alone does not
   * pass): the left side of the files the preview offers to edit ({@link editableFiles}).
   */
  readonly targetSide: CompiledFiles | undefined;
  /** The merge result's compile, resolutions applied. */
  readonly result: CompiledFiles;
  /** The gate of errors new against both heads ({@link refreshGate}). */
  readonly gate: WriteGate;
}

/**
 * A refresh of `head` with `targetHead` up to its write (ADR-0023 "Refresh and scope"), on two
 * heads the caller checked, in this order: the merge base and the caller's `beforeMerge`; a
 * common history (`merge_conflict` `unrelated-histories`) with something to bring in
 * (`invalid_changes` `up-to-date`); the merge (`.bpmn` files whole): conflicts without
 * resolutions are `merge_conflict`  * (`MergeConflictDetails`), resolutions are checked by
 * {@link checkResolutions} (`invalid_resolution`; `payload_too_large` past `limits.maxBytes`, or
 * past `limits.maxFiles` edited non-conflicted files), the caller's `authorizeEdits` on the
 * edited non-conflicted paths, {@link checkEditedSides} (`not-text`) and
 * {@link checkEditedFiles} (`not-in-merge`); then the compile of the result and its gate
 * ({@link refreshGate}: the target head's compile and the branch's renamed keys of
 * `mergeBase..head`, from `appCommits`, read only when the head alone does not pass). Writes
 * nothing.
 */
export async function planRefreshMerge(
  deps: RefreshDependencies,
  input: PlanRefreshMergeInput,
): Promise<PlannedRefreshMerge> {
  const { workspace, models, limits } = deps;
  const { head, targetHead, names } = input;
  const given = input.resolutions ?? [];
  const resolving = given.length > 0;
  // In the order of the merge below (`head`, `targetHead`): its own `merge-base` is then this
  // one's answer, by full ids, not a second process.
  const mergeBase = await workspace.mergeBase(head, targetHead);
  await input.beforeMerge?.(mergeBase);
  if (mergeBase === null) {
    const details: MergeConflictDetails = { conflicts: [], reason: "unrelated-histories" };
    throw new ApiProblem(
      "merge_conflict",
      `${names.branch} and ${names.target} share no history`,
      details,
    );
  }
  if (mergeBase === targetHead) {
    const details: { reason: InvalidChangesReason } = { reason: "up-to-date" };
    throw new ApiProblem(
      "invalid_changes",
      `${names.branch} already holds ${names.target}`,
      details,
    );
  }
  // The branch is `ours`: the first parent, and the side `take: "proposal"` names.
  const merge = await workspace.mergeTree(head, targetHead, { wholeFile: isWholeFile });
  if (merge.status === "conflicted" && !resolving) {
    const details: MergeConflictDetails = {
      conflicts: merge.conflicts.map(({ path, kind }) => ({ path, kind })),
    };
    throw new ApiProblem(
      "merge_conflict",
      `${names.branch} conflicts with ${names.target}; an Expert resolves it`,
      details,
    );
  }
  let resolutions: ReadonlyMap<string, MergeResolution> | undefined;
  let edits: ReadonlyMap<string, string> = new Map();
  let blobs: BlobTexts = new Map();
  if (resolving) {
    const checked = checkResolutions(merge, given);
    if (checked.bytes > limits.maxBytes || checked.edits.size > limits.maxFiles) {
      const limit = checked.bytes > limits.maxBytes ? "maxBytes" : "maxFiles";
      const details: PayloadTooLargeDetails = { limit, ...limits };
      throw new ApiProblem("payload_too_large", "The resolutions are too large", details);
    }
    resolutions = checked.resolutions;
    edits = checked.edits;
    if (edits.size > 0) input.authorizeEdits?.([...edits.keys()]);
    // The merged tree's files the edits replace: each must be a text file there.
    const merged =
      edits.size === 0
        ? new Map<string, MergeStage>()
        : await workspace.readTreeEntries(merge.tree, edits.keys());
    // One read: the taken sides' blobs for the compile, both sides' of each edited conflict,
    // whose text must not replace a binary file or a symlink, and the merged files an
    // edit replaces.
    blobs = await workspace.readBlobs([
      ...takenBlobs(merge, resolutions),
      ...editedBlobs(merge, resolutions),
      ...mergedBlobs(merged),
    ]);
    checkEditedSides(merge, resolutions, blobs);
    checkEditedFiles(edits, merged, blobs);
  }
  // The head's compile is usually cached (its commit stored it); the target's is read only
  // for a gate the head alone does not pass. A taken side is its stage's blob, read by id: a
  // renamed path has its text there.
  const headSide = await models.readCompiled(head);
  const result =
    resolutions === undefined
      ? await models.compileTree(merge)
      : await models.compileResolved(
          merge,
          resolvedFiles(merge, resolutions, blobs, edits),
          resolvedDocuments(merge, resolutions),
        );
  let targetSide: CompiledFiles | undefined;
  const gate = await refreshGate(headSide, result, async () => {
    const [compiled, appCommits] = await Promise.all([
      models.readCompiled(targetHead),
      input.appCommits(),
    ]);
    targetSide = compiled;
    // The branch's renames, mapped from the target head as the review and the merge do.
    const range = { from: mergeBase, to: head };
    const renamedKeys = await proposalRenamedKeys(workspace, range, compiled, result, appCommits);
    return { compiled, renamedKeys };
  });
  return {
    head,
    targetHead,
    mergeBase,
    merge,
    resolutions,
    edits,
    headSide,
    targetSide,
    result,
    gate,
  };
}

/**
 * The non-conflicted files of the merge result that the blocking errors point to
 * (`RefreshVerdict.editable`): each error's `source.file`, sorted by path, but conflicted paths
 * (the dialog resolves them already), `.bpmn` files (ADR-0025), paths outside the workspace files
 * and files the result lacks or holds above `MAX_CONFLICT_TEXT_BYTES`; the first
 * `MAX_EDITABLE_FILES`. The merged text is the result's (the resolutions applied), the target's the
 * target head's compile (`null` without the file there). `[]` when the gate passes.
 */
export function editableFiles(planned: PlannedRefreshMerge): RefreshEditableFile[] {
  const { gate, merge, result, targetSide } = planned;
  if (gate.passes) return [];
  const conflicted = new Set(
    merge.status === "conflicted" ? merge.conflicts.map((conflict) => conflict.path) : [],
  );
  const paths = new Set<string>();
  for (const error of gate.introducedErrors) {
    const path = error.source?.file;
    if (path === undefined || conflicted.has(path)) continue;
    if (isWholeFile(path) || !isWorkspaceFile(path)) continue;
    paths.add(path);
  }
  const files: RefreshEditableFile[] = [];
  for (const path of [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const merged = result.files.get(path);
    if (merged === undefined || Buffer.byteLength(merged, "utf8") > MAX_CONFLICT_TEXT_BYTES) {
      continue;
    }
    files.push({ path, merged, target: targetSide?.files.get(path) ?? null });
    if (files.length === MAX_EDITABLE_FILES) break;
  }
  return files;
}

/** No element diff: a refresh preview names its findings only. */
const NO_CHANGES: ElementChanges = { added: [], removed: [], changed: [] };

/**
 * The gate's verdict on a planned refresh (`RefreshPreview` without a proposal's `number`):
 * both heads, the findings the result adds and resolves against the head, the errors that block
 * it (new against both heads), their names from the result, whether it may be sent, and the
 * files the blocking errors point to that an Expert may edit ({@link editableFiles}).
 */
export function refreshPreviewOf(planned: PlannedRefreshMerge): Omit<RefreshPreview, "number"> {
  const { delta, introducedErrors, passes } = planned.gate;
  const before = planned.headSide.result.model;
  const after = planned.result.result.model;
  return {
    head: planned.head,
    targetHead: planned.targetHead,
    introduced: [...delta.introduced],
    resolved: [...delta.resolved],
    introducedErrors: [...introducedErrors],
    ...previewNames(before, after, NO_CHANGES, [...delta.introduced, ...delta.resolved]),
    canRefresh: passes,
    editable: editableFiles(planned),
  };
}

/**
 * The ETag of {@link refreshConflicts}: the answer is a pure function of both heads (the
 * merge base, the merge and every text follow from them). `v2` names the answer's rules: raise it
 * when the same heads answer differently (a new field, another `MAX_CONFLICT_TEXT_BYTES`).
 */
export function conflictsEtag(heads: RefreshHeads): string {
  return `"conflicts.v2.${heads.head}.${heads.targetHead}"`;
}

/**
 * What a refresh of `head` with `targetHead` conflicts on (`ProposalConflicts` without a
 * proposal's `number`): both heads, the merge base, and per conflicted path (merge-tree's, `.bpmn`
 * files whole) the texts to resolve it from ({@link conflictTexts}, read by blob id: also a path
 * outside the workspace layout and a rename's; a blob above `MAX_CONFLICT_TEXT_BYTES` is not
 * read, {@link largeBlobs}). No conflicts when the merge is clean, the
 * target brings nothing in, or the two share no history (`mergeBase` `null`). Per side the
 * workspace files it changed since the merge base ({@link fileSides}, also for a clean merge); a
 * conflicted path is in none of them. Reads only.
 */
export async function refreshConflicts(
  workspace: GitWorkspace,
  heads: RefreshHeads,
): Promise<Omit<ProposalConflicts, "number">> {
  const { head, targetHead } = heads;
  // The refresh's order: the branch is `ours`, so markers show its side first.
  const merge = await mergeOf(workspace, head, targetHead);
  if (merge === null) {
    return {
      head,
      targetHead,
      mergeBase: null,
      conflicts: [],
      proposalOnly: [],
      bothChanged: [],
      targetOnly: [],
    };
  }
  const { mergeBase } = merge;
  const [own, theirs] = await Promise.all([
    workspace.changedPaths(mergeBase, head),
    mergeBase === targetHead ? [] : workspace.changedPaths(mergeBase, targetHead),
  ]);
  if (merge.status === "clean") {
    return { head, targetHead, mergeBase, conflicts: [], ...fileSides(own, theirs) };
  }
  // The texts by blob id: the stages, and the merged tree's file at each path. Each blob's
  // size first: one above the limit is not read, so the response stays bounded.
  const merged = await workspace.readTreeEntries(merge.tree, markedPaths(merge));
  const ids = conflictBlobs(merge, merged);
  const large = largeBlobs(ids, await workspace.blobSizes(ids));
  const blobs = await workspace.readBlobs(ids.filter((id) => !large.has(id)));
  const conflicts = conflictTexts(merge, { merged, blobs, large });
  return {
    head,
    targetHead,
    mergeBase,
    conflicts,
    ...fileSides(
      own,
      theirs,
      conflicts.map((conflict) => conflict.path),
    ),
  };
}
