import { z } from "zod";
import { FILE_CHANGES_MAX } from "./changes";
import { DiagnosticSchema } from "./payloads";
import { CommitId, ExistingPath, SafeRelativePath } from "./primitives";
import { MergeConflictKind } from "./proposal-review";
import { ProposalNumber, ProposalSummary } from "./proposals";
import { ElementNames, ElementParents, StepNames } from "./upload";

// Refreshing a stale proposal (ADR-0023 "Refresh and scope"): the server merges the target head
// into the proposal (a merge commit on the proposal branch, first parent the proposal head, second
// the target head; no rebase). Conflicts are resolved by Experts, file by file: take the
// proposal's side, take the target's side, or an edited text. Conflict markers are never
// committed, and a `.bpmn` (ADR-0025) only ever takes one side. An edited text may also name a
// file the merge does not conflict on (an edit of the merge result, ADR-0023 update 2026-11-16), so
// an Expert fixes an error that only the merge result has.

/** The two sides of a refresh: the proposal head (the first parent) and the target head. */
export const RESOLUTION_SIDES = ["proposal", "target"] as const;

export const ResolutionSide = z.enum(RESOLUTION_SIDES);

export type ResolutionSide = z.infer<typeof ResolutionSide>;

/**
 * How an Expert resolves one conflicted path: `take` one side's version (a side without the file
 * deletes it; a binary file or a symlink is kept as git holds it), or `content`, the
 * edited text (stored with LF line endings; never with conflict markers, never for a `.bpmn`).
 * A `content` may also name a path the merge does not conflict on (ADR-0023 update
 * 2026-11-16): an edit of the merge result's text file at that path, a workspace file other than
 * a `.bpmn`; `take` stays for conflicted paths only.
 */
export const ConflictResolution = z.union([
  // Only a path that conflicts is taken (`not-conflicted` otherwise), whatever it is called.
  z.strictObject({ path: ExistingPath, take: ResolutionSide }),
  z.strictObject({ path: SafeRelativePath, content: z.string() }),
]);

export type ConflictResolution = z.infer<typeof ConflictResolution>;

/**
 * Body of `POST /api/v1/proposals/:number/refresh`: the heads the caller saw (compare-and-swap on
 * both: `proposal_changed`, `ref_changed`; nothing retries) and, for a merge with conflicts, one
 * resolution per conflicted path (Experts with the `commit` scope only), plus any edits of
 * non-conflicted files of the merge result (`content`). Without `resolutions` a conflicted
 * refresh is `merge_conflict`.
 */
export const RefreshProposalRequest = z.strictObject({
  expectedHead: CommitId,
  expectedTargetHead: CommitId,
  resolutions: z.array(ConflictResolution).max(FILE_CHANGES_MAX).min(1).optional(),
});

export type RefreshProposalRequest = z.infer<typeof RefreshProposalRequest>;

/** Answer of a refresh: the proposal (its `base` is now the target head) and the merge commit. */
export const RefreshProposalResponse = z.object({
  proposal: ProposalSummary,
  /** The merge commit on the proposal branch: its new head. */
  commit: CommitId,
});

export type RefreshProposalResponse = z.infer<typeof RefreshProposalResponse>;

/**
 * Why resolutions are refused (`details.reason` of `invalid_resolution`, 422):
 * - `not-conflicted`: a `take` for a path that does not conflict (also: the merge is clean); an
 *   edited text for such a path is an edit of the merge result;
 * - `unresolved`: a conflicted path without a resolution;
 * - `duplicate-path`: a path resolved twice;
 * - `whole-file`: an edited text for a `.bpmn` (ADR-0025: take the proposal or the target side);
 * - `conflict-markers`: an edited text that still holds conflict markers (`<<<<<<<`, `>>>>>>>`
 *   or `|||||||` at the start of a line);
 * - `not-unicode`: an edited text that is not well-formed Unicode (a lone surrogate,
 *   `isWellFormed`), which UTF-8 would store as U+FFFD (as `invalid_changes` `not-unicode`);
 * - `not-text`: an edited text for a path where the proposal or the target has no text, a binary
 *   file or a symlink (`ConflictFiles`): the text would replace it; take a side;
 * - `not-in-merge`: an edited text for a path that does not conflict and that the merge result
 *   holds no text file at: deleted or never there, a binary file, a symlink, or a path
 *   outside the workspace files (`c4visual.json`, `*.c4v`); an edit never creates, deletes or
 *   moves a file.
 */
export const INVALID_RESOLUTION_REASONS = [
  "not-conflicted",
  "unresolved",
  "duplicate-path",
  "whole-file",
  "conflict-markers",
  "not-unicode",
  "not-text",
  "not-in-merge",
] as const;

export const InvalidResolutionReason = z.enum(INVALID_RESOLUTION_REASONS);

export type InvalidResolutionReason = z.infer<typeof InvalidResolutionReason>;

/**
 * A line that starts a conflict marker: `<<<<<<<`, `>>>>>>>` or diff3's `|||||||`, followed by a
 * space or the line end.
 */
const CONFLICT_MARKER = /^(?:<{7}|>{7}|\|{7})(?: |$)/m;

/**
 * True when `text` still holds git conflict markers at the start of a line (LF or CRLF): the one
 * rule of `invalid_resolution` `conflict-markers`. The server refuses such an edited text, and the
 * web's refresh dialog refuses it before sending.
 */
export function hasConflictMarkers(text: string): boolean {
  return CONFLICT_MARKER.test(text.replaceAll("\r\n", "\n"));
}

/** `details` of `invalid_resolution`: the reason and the path it is about. */
export const InvalidResolutionDetails = z.object({
  reason: InvalidResolutionReason,
  path: ExistingPath,
});

export type InvalidResolutionDetails = z.infer<typeof InvalidResolutionDetails>;

/**
 * The largest blob, in bytes, whose text the conflicts of a refresh show: a side's file,
 * or git's merge with markers, above it is not read; its text is `null` and its file type
 * `large`, so the response stays bounded also for a large file a push brought in.
 */
export const MAX_CONFLICT_TEXT_BYTES = 1024 * 1024;

/**
 * What one side of a conflict has at its path: `none`, no file (taking that side deletes
 * the path); `text`, a regular file with UTF-8 text; `binary`, a regular file that is not UTF-8,
 * and also any other entry git has there without a text (a submodule); `symlink`, a symbolic link
 * (mode `120000`); `large`, a regular file above {@link MAX_CONFLICT_TEXT_BYTES}, whose text is
 * not read. A `binary` or `symlink` entry comes only from history written outside the
 * app's channels, such as a non-UTF-8 file or a symlink the repository already held: ADR-0024
 * refuses both on every push. Taking a `binary`, `symlink` or `large` side keeps that side's entry
 * as git holds it.
 */
export const CONFLICT_FILE_TYPES = ["none", "text", "binary", "symlink", "large"] as const;

export const ConflictFileType = z.enum(CONFLICT_FILE_TYPES);

export type ConflictFileType = z.infer<typeof ConflictFileType>;

/** What the merge base, the proposal and the target each have at a conflicted path. */
export const ConflictFiles = z.object({
  base: ConflictFileType,
  proposal: ConflictFileType,
  target: ConflictFileType,
});

export type ConflictFiles = z.infer<typeof ConflictFiles>;

/**
 * One path the refresh cannot merge, with the texts an Expert resolves it from: each side's
 * version of that path as git's merge stages hold it, also for a file outside the workspace
 * layout (a README) and for a rename or file/directory conflict, whose sides have the file under
 * another path. A text is `null` for a side without the file, where that side's file is
 * no text (a symlink, or not UTF-8: a binary file) and where it is larger than
 * {@link MAX_CONFLICT_TEXT_BYTES}; such a path is resolved by taking a side. `files`
 * tells them apart.
 */
export const ProposalConflict = z.object({
  /** Repository-relative POSIX path, as in the merged tree. */
  path: ExistingPath,
  kind: MergeConflictKind,
  /**
   * A `.bpmn` (ADR-0025) or the text of a document (`.md`, ADR-0049): one whole-file conflict,
   * resolved only by taking a side.
   */
  wholeFile: z.boolean(),
  /**
   * The side the dialog starts with: the scenario's own text (`proposal`) of a document when a
   * scenario is updated from its source. Absent: nothing is preselected, as in the refresh of a
   * proposal, where an Expert chooses. The refresh itself always needs the resolution.
   */
  preselected: z.enum(["proposal", "target"]).optional(),
  /** The merge base's version. */
  base: z.string().nullable(),
  /** The proposal head's version (`take: "proposal"`). */
  proposal: z.string().nullable(),
  /** The target head's version (`take: "target"`). */
  target: z.string().nullable(),
  /**
   * What each side has at the path: a side whose text is `null` has no file (`none`),
   * one that is no text (`binary`, `symlink`) or one too large to show (`large`), which
   * taking that side keeps.
   */
  files: ConflictFiles,
  /**
   * git's merge of the file with conflict markers (the proposal's side first), the starting
   * point of an edited text; for `modify-delete` the changed version without markers. `null`
   * for a whole-file conflict, when the merged tree has no such file and when it is larger than
   * {@link MAX_CONFLICT_TEXT_BYTES}: then every side with a text is `large` too, so the
   * path takes a side and an edit never starts without the markers.
   */
  marked: z.string().nullable(),
});

export type ProposalConflict = z.infer<typeof ProposalConflict>;

/**
 * What a refresh of one branch with another head would conflict on, without its subject: the
 * shape shared by a proposal's conflicts ({@link ProposalConflicts}, the target merged in) and a
 * scenario's (`ScenarioConflicts`, `main` merged in). `head` is the refreshed
 * branch's head (`ours`, the merge's first parent; "proposal" in the texts and the resolutions'
 * `take`), `targetHead` the head brought in (`theirs`): the heads a refresh then names.
 * `conflicts` is sorted by path and `[]` when the refresh merges cleanly, has nothing to bring
 * in (`mergeBase` = `targetHead`) or the two share no history (`mergeBase` `null`). The other
 * files either side changed since the merge base, per side, label the dialog's rows: what stays
 * (`proposalOnly`, "nur im Vorschlag geändert"), what git merges (`bothChanged`, "auf beiden
 * Seiten geändert", wird zusammengeführt) and what the refresh brings in untouched
 * (`targetOnly`, "nur in main geändert", wird übernommen). A path is in at most one of the four
 * lists.
 */
export const RefreshConflicts = z.object({
  head: CommitId,
  targetHead: CommitId,
  /** The best common ancestor of `head` and `targetHead`; `null` without a common history. */
  mergeBase: CommitId.nullable(),
  conflicts: z.array(ProposalConflict),
  /**
   * The workspace files (`c4visual.json`, `*.c4v`, `*.bpmn`, `*.md`) the refreshed branch changed since
   * the merge base and the other side did not, sorted by path: the refresh keeps the branch's
   * version (a deletion included). `[]` when the two share no history.
   */
  proposalOnly: z.array(ExistingPath),
  /**
   * The workspace files both sides changed since the merge base that git merges without a
   * conflict, sorted by path (a conflict is in `conflicts`, never here). `[]` when the target
   * brings nothing in or the two share no history.
   */
  bothChanged: z.array(ExistingPath),
  /**
   * The workspace files the target changed since the merge base and the refreshed branch did
   * not, sorted by path: the refresh takes the target's version (a deletion included). A file
   * both sides changed is a conflict or merges; it is never listed here. `[]` when the target
   * brings nothing in or the two share no history.
   */
  targetOnly: z.array(ExistingPath),
});

export type RefreshConflicts = z.infer<typeof RefreshConflicts>;

/**
 * Answer of `GET /api/v1/proposals/:number/conflicts`: what refreshing the open proposal onto
 * its target's current head would conflict on, for the resolution UI ({@link RefreshConflicts}
 * with the proposal's number). `head` and `targetHead` are the heads a refresh then names
 * (`expectedHead`, `expectedTargetHead`).
 */
export const ProposalConflicts = z.object({
  number: ProposalNumber,
  ...RefreshConflicts.shape,
});

export type ProposalConflicts = z.infer<typeof ProposalConflicts>;

/**
 * Body of `POST /api/v1/proposals/:number/refresh/preview`: what the refresh would send (both
 * heads and, for a conflicted merge, one resolution per conflicted path). The preview runs the
 * refresh's checks and its gate on the same merge and writes nothing.
 */
export const PreviewRefreshRequest = RefreshProposalRequest;

export type PreviewRefreshRequest = z.infer<typeof PreviewRefreshRequest>;

/**
 * The most files a refresh preview offers to edit (`RefreshVerdict.editable`): the files
 * the blocking errors point to, sorted by path, the first this many.
 */
export const MAX_EDITABLE_FILES = 20;

/**
 * A non-conflicted file of the merge result that a blocking error points to, with the texts the
 * dialog's comparison starts from (ADR-0023 update 2026-11-16): the merge result's text
 * (with the request's resolutions applied) and the target's. Sending an edited `content` for its
 * `path` is an edit of the merge result.
 */
export const RefreshEditableFile = z.object({
  path: SafeRelativePath,
  /** The merge result's text of the file (the right side of the comparison, to edit). */
  merged: z.string(),
  /** The target head's text of the file (the left side, read-only); `null` without the file. */
  target: z.string().nullable(),
});

export type RefreshEditableFile = z.infer<typeof RefreshEditableFile>;

/**
 * The gate's verdict on a refresh before it is sent, without its subject: the shape shared by a
 * proposal's preview ({@link RefreshPreview}) and a scenario's (`ScenarioRefreshPreview`).
 * ADR-0021, the refresh's rule: an error blocks only when neither head has it. The findings are the
 * delta against the refreshed branch's head, what the refresh changes on it.
 */
export const RefreshVerdict = z.object({
  /** The refreshed branch's head the preview merged (the request's `expectedHead`). */
  head: CommitId,
  /** The head it merged in (a proposal's target, a scenario's `main`). */
  targetHead: CommitId,
  /** Findings the merge result adds against the branch head, sorted (`compareDiagnostics`). */
  introduced: z.array(DiagnosticSchema),
  /** Findings of the branch head the merge result no longer has, sorted. */
  resolved: z.array(DiagnosticSchema),
  /**
   * The errors that block the refresh: introduced against the branch head and against the
   * target head (`compile_errors` would name the same), sorted; `[]` when it may be sent.
   */
  introducedErrors: z.array(DiagnosticSchema),
  /** Display names of the findings' targets and key params, from the merge result. */
  names: ElementNames,
  /** The parent of every part and of every column (its table, spec 1.2) in `names`. */
  parents: ElementParents,
  /** Step names of the processes in `names`, from the merge result. */
  steps: StepNames,
  /** `introducedErrors` is empty: the refresh passes the gate. */
  canRefresh: z.boolean(),
  /**
   * The non-conflicted files of the merge result that `introducedErrors` point to:
   * workspace text files other than a `.bpmn`, each up to {@link MAX_CONFLICT_TEXT_BYTES}, sorted
   * by path, at most {@link MAX_EDITABLE_FILES}; `[]` when the refresh passes. Optional, so an
   * older server's answer still decodes (none to edit).
   */
  editable: z.array(RefreshEditableFile).optional(),
});

export type RefreshVerdict = z.infer<typeof RefreshVerdict>;

/**
 * Answer of the proposal refresh preview ({@link RefreshVerdict} with the proposal's number):
 * `head` is the proposal head, `targetHead` the target head (the request's `expectedTargetHead`).
 */
export const RefreshPreview = z.object({
  number: ProposalNumber,
  ...RefreshVerdict.shape,
});

export type RefreshPreview = z.infer<typeof RefreshPreview>;
