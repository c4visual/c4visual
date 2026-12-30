/**
 * Refreshing a stale proposal without React (docs/design/README.md "Prüfung", ADR-0023 "Refresh
 * and scope"): who may press "Aktualisieren" and how, what a refresh sends, the per-file choices
 * of the conflict dialog, the client-side checks for conflict markers and for text that is not
 * valid Unicode, how a refusal reads, the gate's verdict before sending, and the
 * edits of non-conflicted files of the merge result after the gate refused it.
 * The buttons and the dialog (`proposal-refresh-buttons.tsx`, `proposal-refresh-dialog.tsx`) and
 * the tests share them. This only shapes the UI; the server decides (invariant 8).
 */
import {
  type Audience,
  CompileErrorsDetails,
  type ConflictResolution,
  type RefreshVerdict as GateVerdict,
  hasConflictMarkers,
  InvalidChangesDetails,
  InvalidResolutionDetails,
  MergeConflictDetails,
  PayloadTooLargeDetails,
  type ProposalConflict,
  type ProposalReview,
  type ProposalSummary,
  type RefreshEditableFile,
  type RefreshProposalRequest,
  ROUTES,
  roleAllows,
  type TokenScope,
} from "@c4visual/api-contract";
import { type Diagnostic, isDocumentPath } from "@c4visual/model";
import { ApiRequestError } from "../../lib/api";
import { changesAsAuthor } from "./author-rights";
import { type ActionViewer, type ForbiddenProblemKey, forbiddenProblem } from "./proposal-actions";
import { HEAD_MISSING_KEY } from "./proposal-text";

/**
 * What "Aktualisieren" does for the viewer: `direct` refreshes at once (a clean merge: the author,
 * a keyuser or above, or an Expert; ADR-0023), `resolve` opens the conflict dialog (a conflicted
 * merge: Experts and admins in Expert mode, whose refresh carries resolutions), `none` shows no
 * button. Only an open, stale proposal whose target still exists and shares its history is
 * refreshed; Management mode refreshes nothing. An interview proposal has no author who refreshes
 * it (`changesAsAuthor`, ADR-0017): only Experts and admins do.
 */
export type RefreshMode = "direct" | "resolve" | "none";

export function refreshMode(
  proposal: Pick<ProposalSummary, "status" | "createdBy" | "origin">,
  review: Pick<ProposalReview, "status" | "stale" | "targetHead" | "mergeBase" | "mergeable">,
  viewer: ActionViewer,
): RefreshMode {
  if (proposal.status !== "open" || review.status !== "open") return "none";
  if (!review.stale || review.targetHead === null || review.mergeBase === null) return "none";
  if (viewer.audience === "management") return "none";
  const expert = roleAllows("expert", viewer.role);
  if (!review.mergeable) return expert && viewer.audience === "expert" ? "resolve" : "none";
  const author = changesAsAuthor(proposal, viewer.userId);
  const allowed = roleAllows(ROUTES.refreshProposal.role, viewer.role) && (author || expert);
  return allowed ? "direct" : "none";
}

/**
 * Whether the Key-User author sees the note "**main hat sich geändert.**" with its secondary
 * "Aktualisieren" under the header: Key-User mode, the viewer changes the proposal as its author
 * (`changesAsAuthor`: they wrote it, and it is not an interview proposal), and a clean refresh is
 * theirs to do. An Expert who is not the author sees no note ("Ihr Vorschlag" is not theirs); in
 * Expert mode the Übernahme panel carries the button instead.
 */
export function showsStaleNotice(mode: RefreshMode, audience: Audience, author: boolean): boolean {
  return mode === "direct" && audience === "keyuser" && author;
}

/**
 * The two heads a refresh names (ADR-0023: compare-and-swap on both): the refreshed branch's
 * (a proposal's, a scenario's) and the one it brings in (the proposal's target, `main`).
 */
export interface RefreshHeads {
  readonly head: string;
  readonly targetHead: string;
}

/**
 * What the conflict dialog sends, without its subject's field names: both heads and, for
 * a conflicted merge, one resolution per conflicted path. `proposalRefreshRequest` and
 * `scenarioRefreshRequest` (`features/scenarios/scenario-refresh.ts`) make the request bodies.
 */
export interface RefreshSend {
  readonly heads: RefreshHeads;
  readonly resolutions?: readonly ConflictResolution[];
}

/** The two heads a refresh names (ADR-0023: compare-and-swap on both), and the resolutions. */
export function refreshRequest(
  heads: RefreshHeads,
  resolutions?: readonly ConflictResolution[],
): RefreshProposalRequest {
  return {
    expectedHead: heads.head,
    expectedTargetHead: heads.targetHead,
    ...(resolutions === undefined || resolutions.length === 0
      ? {}
      : { resolutions: [...resolutions] }),
  };
}

// --- The conflict dialog -------------------------------------------------------------------------

/**
 * How the Expert resolves one conflicted file: "Fassung des Vorschlags", "Fassung aus <Ziel>", or
 * "Im Vergleich bearbeiten" (an edited text).
 */
export type ConflictChoice = "proposal" | "target" | "edit";

/**
 * Whether a file only takes a side: a `.bpmn` (ADR-0025) and the text of a document (ADR-0049), both
 * `wholeFile`, and a file where the proposal or the target has a binary file or a symlink
 * (`files`), which has no text to compare or edit (an edit would replace it with a text), or a file
 * too large to show (`large`), whose text the server does not send.
 */
export function takesSideOnly(conflict: Pick<ProposalConflict, "wholeFile" | "files">): boolean {
  return conflict.wholeFile || !hasTextSides(conflict);
}

/** Whether neither the proposal nor the target has a binary, large or symlinked file at the path. */
function hasTextSides(conflict: Pick<ProposalConflict, "files">): boolean {
  const { proposal, target } = conflict.files;
  return [proposal, target].every((side) => side === "none" || side === "text");
}

/** The choices a file offers: one that only takes a side (`takesSideOnly`) has no edit. */
export function conflictChoices(
  conflict: Pick<ProposalConflict, "wholeFile" | "files">,
): ConflictChoice[] {
  return takesSideOnly(conflict) ? ["proposal", "target"] : ["proposal", "target", "edit"];
}

/**
 * The choice a file starts with: the comparison where it is offered (the designs' default), none
 * for a file that only takes a side (`takesSideOnly`: a `.bpmn`, a document, a binary file or a
 * symlink), which waits for the Expert to pick a side. A side the server preselects wins: the
 * scenario's own text of a document when a scenario is updated from its source (ADR-0049).
 */
export function defaultChoice(
  conflict: Pick<ProposalConflict, "wholeFile" | "files" | "preselected">,
): ConflictChoice | undefined {
  return conflict.preselected ?? (takesSideOnly(conflict) ? undefined : "edit");
}

/** What the 12px line under a file's choices says (`proposals.refresh.dialog.hint.*`). */
export type ChoiceHint =
  | "bpmn"
  | "document"
  | "documentProposal"
  | "documentTarget"
  | "noText"
  | "edit"
  | "proposal"
  | "target"
  | "proposalDeletes"
  | "targetDeletes"
  | "proposalBinary"
  | "targetBinary"
  | "proposalSymlink"
  | "targetSymlink"
  | "proposalLarge"
  | "targetLarge";

/**
 * The hint for a file's choice: none yet (a `.bpmn` or a document waits for a side; so does a file
 * where a side has a binary file, a symlink or a file too large to show, whose hint says there is
 * no text to merge), the edit, or the taken side by what that side has at the path (`files`): no
 * file deletes it, a binary file, a symlink or a large file stays as that side has it (its text is
 * `null` too, but it is no deletion), a text is that side's version. A document's hint says that its
 * text is not merged also once a side is taken: a scenario's own text starts preselected.
 */
export function choiceHint(
  conflict: Pick<ProposalConflict, "path" | "wholeFile" | "files">,
  choice: ConflictChoice | undefined,
): ChoiceHint {
  const document = conflict.wholeFile && isDocumentPath(conflict.path);
  if (choice === undefined) {
    if (!hasTextSides(conflict)) return "noText";
    return document ? "document" : "bpmn";
  }
  if (choice === "edit") return "edit";
  switch (conflict.files[choice]) {
    case "none":
      return `${choice}Deletes`;
    case "binary":
      return `${choice}Binary`;
    case "symlink":
      return `${choice}Symlink`;
    case "large":
      return `${choice}Large`;
    case "text":
      if (!document) return choice;
      return choice === "proposal" ? "documentProposal" : "documentTarget";
  }
}

/**
 * The text an edit starts from: git's merge with conflict markers (for `modify-delete` the
 * surviving version), else the proposal's, else the target's version.
 */
export function startText(
  conflict: Pick<ProposalConflict, "marked" | "proposal" | "target">,
): string {
  return conflict.marked ?? conflict.proposal ?? conflict.target ?? "";
}

/**
 * Whether an edited text is valid Unicode: no lone surrogate (`isWellFormed`), which UTF-8 would
 * store as U+FFFD. The server refuses such a text (`invalid_resolution`, `not-unicode`) with the
 * same rule (`apps/server/src/proposals/refresh.ts`); the dialog refuses it before sending.
 */
export function isValidUnicode(text: string): boolean {
  return text.isWellFormed();
}

/** The dialog's state per conflicted path: the choice and, for an edit, the text. */
export interface ConflictState {
  readonly choice: ConflictChoice | undefined;
  readonly text: string;
  /**
   * The text the edit started from on the heads where the user began it, kept when the edit is
   * carried over to new heads (whose own start differs); without it, the heads' `initial` text.
   * A text other than its start is an edit, an emptied one included; one put back to its start
   * is none (`isEditedConflict`).
   */
  readonly start?: string;
}

export type ConflictStates = Readonly<Record<string, ConflictState>>;

/** Every conflict at its default choice, the edit starting from `startText`. */
export function initialStates(conflicts: readonly ProposalConflict[]): ConflictStates {
  return Object.fromEntries(
    conflicts.map((conflict) => [
      conflict.path,
      { choice: defaultChoice(conflict), text: startText(conflict) },
    ]),
  );
}

/**
 * The resolutions the dialog sends, or why it cannot yet: `unresolved` lists the paths without a
 * choice (a `.bpmn`, a binary file or a symlink waits for a side), `markers` the edited texts
 * that still hold conflict markers, `notUnicode` the other edited texts that are not valid
 * Unicode (`isValidUnicode`).
 * Only with all three empty does "Aktualisieren" send; `resolutions` holds exactly one entry
 * per conflict, in the conflicts' order, an edit with LF line endings.
 */
export function conflictResolutions(
  conflicts: readonly ProposalConflict[],
  states: ConflictStates,
): {
  readonly resolutions: ConflictResolution[];
  readonly unresolved: string[];
  readonly markers: string[];
  readonly notUnicode: string[];
} {
  const resolutions: ConflictResolution[] = [];
  const unresolved: string[] = [];
  const markers: string[] = [];
  const notUnicode: string[] = [];
  for (const conflict of conflicts) {
    const state = states[conflict.path];
    const choice = state?.choice;
    if (choice === undefined || !conflictChoices(conflict).includes(choice)) {
      unresolved.push(conflict.path);
    } else if (choice === "edit") {
      const content = (state?.text ?? "").replaceAll("\r\n", "\n");
      if (hasConflictMarkers(content)) markers.push(conflict.path);
      else if (!isValidUnicode(content)) notUnicode.push(conflict.path);
      else resolutions.push({ path: conflict.path, content });
    } else {
      resolutions.push({ path: conflict.path, take: choice });
    }
  }
  return { resolutions, unresolved, markers, notUnicode };
}

// --- Edits of the merge result ------------------------------------------------------------

/**
 * How the Expert treats a non-conflicted file a blocking error points to (ADR-0023 update
 * 2026-11-16): "Ergebnis der Zusammenführung" (as git merged it, nothing sent) or "Im Vergleich
 * bearbeiten" (an edited text, sent as a resolution of that path).
 */
export type MergedFileChoice = "merged" | "edit";

/** The dialog's state of one such file. */
export interface MergedFileState {
  readonly choice: MergedFileChoice;
  /** The merge result's text when the preview first offered the file: the edit starts from it. */
  readonly merged: string;
  /** The target's text, the comparison's read-only side (`null`: no such file there). */
  readonly target: string | null;
  /** The edited text. */
  readonly text: string;
}

/**
 * Whether a merged file holds the user's edit: a text other than the one the edit started from
 * (`merged`). An emptied file is an edit; one put back to its start (an undo) is none.
 */
export function isEditedMergedFile(file: MergedFileState): boolean {
  return file.text !== file.merged;
}

/**
 * Whether a conflict's text holds the user's edit: a text other than the one the edit started
 * from (`start`, else `before`'s, the heads' `initial`). An emptied text is an edit; one put back
 * to its start (an undo) is none.
 */
export function isEditedConflict(state: ConflictState, before: ConflictState | undefined): boolean {
  return state.text !== (state.start ?? before?.text);
}

export type MergedFileStates = Readonly<Record<string, MergedFileState>>;

/**
 * The states with the files a preview offers (`RefreshVerdict.editable`) that the dialog does not
 * know yet, at "Ergebnis der Zusammenführung"; a known file keeps its state and its first texts
 * (a later preview's merged text already holds the edit) but takes the preview's target text, the
 * comparison's other side on the current heads (an edit carried over from a conflict starts with
 * the old conflict's).
 */
export function offerMergedFiles(
  states: MergedFileStates,
  editable: readonly RefreshEditableFile[],
): MergedFileStates {
  const changed = editable.filter((file) => {
    const known = states[file.path];
    return known === undefined || known.target !== file.target;
  });
  if (changed.length === 0) return states;
  return {
    ...states,
    ...Object.fromEntries(
      changed.map((file) => {
        const known = states[file.path];
        // A known file keeps its texts (a later merged text holds the edit) and takes the
        // target's text the preview names: the comparison's other side on these heads.
        return [
          file.path,
          known === undefined
            ? { choice: "merged", merged: file.merged, target: file.target, text: file.merged }
            : { ...known, target: file.target },
        ];
      }),
    ),
  };
}

/**
 * The files the dialog shows, sorted by path: those the latest preview offers (`offered`, the
 * paths of its `editable`) and those being edited, whose error the edit may have fixed.
 */
export function shownMergedFiles(states: MergedFileStates, offered: readonly string[]): string[] {
  const offeredPaths = new Set(offered);
  return Object.keys(states)
    .filter((path) => offeredPaths.has(path) || states[path]?.choice === "edit")
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The edits the dialog sends with its resolutions (`content` of each file at "Im Vergleich
 * bearbeiten", LF, sorted by path), or why it cannot yet: `markers` the edited texts that hold
 * conflict markers, `notUnicode` the others that are not valid Unicode. The server checks the
 * same rules (`invalid_resolution`).
 */
export function mergedFileEdits(states: MergedFileStates): {
  readonly resolutions: ConflictResolution[];
  readonly markers: string[];
  readonly notUnicode: string[];
} {
  const resolutions: ConflictResolution[] = [];
  const markers: string[] = [];
  const notUnicode: string[] = [];
  for (const path of shownMergedFiles(states, [])) {
    const content = (states[path]?.text ?? "").replaceAll("\r\n", "\n");
    if (hasConflictMarkers(content)) markers.push(path);
    else if (!isValidUnicode(content)) notUnicode.push(path);
    else resolutions.push({ path, content });
  }
  return { resolutions, markers, notUnicode };
}

/**
 * Whether a refusal for new errors offers "Dateien im Vergleich bearbeiten", which opens the
 * refresh dialog with the files the errors point to: Experts and admins in Expert mode,
 * whose refresh may carry resolutions (the `commit` scope; the server decides).
 */
export function editsInDialog(
  problem: Pick<RefreshProblem, "key">,
  viewer: Pick<ActionViewer, "role" | "audience">,
): boolean {
  return (
    isCompileErrors(problem) && viewer.audience === "expert" && roleAllows("expert", viewer.role)
  );
}

// --- Refusals ------------------------------------------------------------------------------------

/** The refusal texts of a refresh that `proposals.actions.problem` does not have. */
export type RefreshProblemKey =
  | "conflict"
  | "unrelatedHistories"
  | "upToDate"
  | "compileErrors"
  | "resolutionsStale"
  | "wholeFile"
  | "wholeDocument"
  | "markers"
  | "notUnicode"
  | "notText"
  | "notInMerge"
  | "tooLarge"
  | "tooLargeBytes"
  | "tooManyFiles";

/**
 * The refusal texts of a scenario's refresh that name the scenario (`scenarios.refresh.problem`;
 * `compileErrors` says where to fix the new errors: in the scenario): the others are the proposal
 * refresh's (the resolutions' refusals) and the header actions' (`forbidden` and its reasons,
 * `network`, `failed`), which name no subject.
 */
export type ScenarioRefreshProblemKey =
  | "moved"
  | "conflict"
  | "unrelatedHistories"
  | "upToDate"
  | "notFound"
  | "unknown"
  | "compileErrors";

/** The texts a refresh shares with the header's actions. */
type SharedProblemKey =
  | "caseTwin"
  | "unsafePath"
  | "proposalChanged"
  | "targetChanged"
  | "notOpen"
  | "notFound"
  | "targetGone"
  | ForbiddenProblemKey
  | "network"
  | "unknown"
  | "failed";

/**
 * A refused refresh as the page shows it: the text and its params, whether the proposal reloads
 * (every 409, a gone proposal or target, nothing to bring in: the page no longer shows what the
 * server sees; the dialog then closes and the note goes under the header) and whether the
 * conflicts reload (resolutions that no longer match them). The others stay where they happened:
 * in the dialog, or under the header for a direct refresh; so does a head commit that is gone
 * (`proposal_head_missing`): reloading cannot bring it back, only an admin's restore can.
 *
 * A refresh refused for new errors (`compileErrors`) carries them (`errors`, the 422's
 * `details.introduced`): the note lists the first `NAMED_ERRORS` under its text
 * (`NewErrorList`), so the Expert reads which error it is and where, not only how many.
 */
export interface RefreshProblem {
  readonly key:
    | `proposals.actions.problem.${SharedProblemKey}`
    | `proposals.refresh.problem.${RefreshProblemKey}`
    | `scenarios.refresh.problem.${ScenarioRefreshProblemKey}`
    | typeof HEAD_MISSING_KEY;
  readonly params: {
    readonly target: string;
    readonly count?: number;
    readonly path?: string;
    readonly twin?: string;
    /** `forbiddenTokenScope`: the missing scope, named by its label (`problemValues`). */
    readonly scope?: TokenScope;
    /** `tooLargeBytes` (in MB) and `tooManyFiles`: the server's limit. */
    readonly max?: number;
  };
  readonly reload: boolean;
  /** `compileErrors`: the new errors the server names, in its order (`compareDiagnostics`). */
  readonly errors?: readonly Diagnostic[];
}

/**
 * The errors a 422 `compile_errors` names (`CompileErrorsDetails.introduced`, severity `error`);
 * none when the body does not parse.
 */
export function introducedErrorsOf(details: unknown): readonly Diagnostic[] {
  const parsed = CompileErrorsDetails.safeParse(details);
  if (!parsed.success) return [];
  return parsed.data.introduced.filter((diagnostic) => diagnostic.severity === "error");
}

/** Whether a refusal says the refresh would bring new errors (a proposal's or a scenario's text). */
export function isCompileErrors(problem: Pick<RefreshProblem, "key">): boolean {
  return (
    problem.key === "proposals.refresh.problem.compileErrors" ||
    problem.key === "scenarios.refresh.problem.compileErrors"
  );
}

function shared(key: SharedProblemKey, target: string, reload: boolean): RefreshProblem {
  return { key: `proposals.actions.problem.${key}`, params: { target }, reload };
}

function own(
  key: RefreshProblemKey,
  params: RefreshProblem["params"],
  reload: boolean,
): RefreshProblem {
  return { key: `proposals.refresh.problem.${key}`, params, reload };
}

const MIB = 1024 * 1024;

/**
 * A refresh whose resolutions pass the server's limits (`payload_too_large`, 413: their bytes past
 * `C4V_UPLOAD_MAX_MB`, or more edited non-conflicted files than `C4V_UPLOAD_MAX_FILES`): no retry
 * helps, so the text says which limit and stays where it happened.
 */
function tooLarge(details: unknown, target: string): RefreshProblem {
  const parsed = PayloadTooLargeDetails.safeParse(details);
  if (!parsed.success) return own("tooLarge", { target }, false);
  return parsed.data.limit === "maxBytes"
    ? own(
        "tooLargeBytes",
        { target, max: Math.max(1, Math.floor(parsed.data.maxBytes / MIB)) },
        false,
      )
    : own("tooManyFiles", { target, max: parsed.data.maxFiles }, false);
}

/** How a refused refresh of a proposal into `target` reads. */
export function refreshProblem(error: unknown, target: string): RefreshProblem {
  if (!(error instanceof ApiRequestError)) return shared("failed", target, false);
  switch (error.code) {
    case "proposal_changed":
      return shared("proposalChanged", target, true);
    case "ref_changed":
      return shared("targetChanged", target, true);
    case "merge_conflict": {
      const details = MergeConflictDetails.safeParse(error.details);
      if (details.success && details.data.reason === "unrelated-histories") {
        return own("unrelatedHistories", { target }, true);
      }
      return own("conflict", { target }, true);
    }
    case "invalid_resolution": {
      const details = InvalidResolutionDetails.safeParse(error.details);
      if (!details.success) return own("resolutionsStale", { target }, false);
      const { reason, path } = details.data;
      if (reason === "whole-file") {
        const key = isDocumentPath(path) ? "wholeDocument" : "wholeFile";
        return own(key, { target, path }, false);
      }
      if (reason === "conflict-markers") return own("markers", { target, path }, false);
      if (reason === "not-unicode") return own("notUnicode", { target, path }, false);
      if (reason === "not-text") return own("notText", { target, path }, false);
      if (reason === "not-in-merge") return own("notInMerge", { target, path }, false);
      return own("resolutionsStale", { target, path }, false);
    }
    case "compile_errors": {
      const errors = introducedErrorsOf(error.details);
      return { ...own("compileErrors", { target, count: errors.length }, false), errors };
    }
    case "invalid_changes": {
      const parsed = InvalidChangesDetails.safeParse(error.details);
      if (parsed.success && parsed.data.reason === "unsafe-path") {
        const { path, twin } = parsed.data;
        if (path === undefined) return shared("failed", target, false);
        return {
          ...shared(twin === undefined ? "unsafePath" : "caseTwin", target, false),
          params: { target, path, ...(twin === undefined ? {} : { twin }) },
        };
      }
      return own("upToDate", { target }, true);
    }
    case "proposal_not_open":
      return shared("notOpen", target, true);
    case "proposal_not_found":
      return shared("notFound", target, true);
    case "ref_not_found":
      return shared("targetGone", target, true);
    case "proposal_head_missing":
      return { key: HEAD_MISSING_KEY, params: { target }, reload: false };
    case "payload_too_large":
      return tooLarge(error.details, target);
    case "forbidden": {
      const { key, scope } = forbiddenProblem(error.details);
      const refused = shared(key, target, false);
      return scope === undefined ? refused : { ...refused, params: { target, scope } };
    }
    case "network_error":
      return shared("network", target, false);
    // The decisions of a conflict stay.
    case "outcome_unknown":
      return shared("unknown", target, false);
    default:
      return shared("failed", target, false);
  }
}

/**
 * What the conflict dialog says when `GET …/conflicts` fails without reloading the page: the
 * head commit is gone (`proposal_head_missing`, no retry helps), else "Bitte versuchen Sie es
 * noch einmal".
 */
export function conflictsLoadKey(
  error: unknown,
): typeof HEAD_MISSING_KEY | "proposals.refresh.dialog.loadError" {
  return error instanceof ApiRequestError && error.code === "proposal_head_missing"
    ? HEAD_MISSING_KEY
    : "proposals.refresh.dialog.loadError";
}

/**
 * Whether a refusal says a head moved since the dialog loaded its conflicts: the proposal's
 * branch or its target (`proposal_changed`, `ref_changed`), or a scenario's (`moved`). The
 * conflict dialog then keeps its work and loads the conflicts of the new heads.
 */
export function headsMoved(problem: Pick<RefreshProblem, "key">): boolean {
  return (
    problem.key === "proposals.actions.problem.proposalChanged" ||
    problem.key === "proposals.actions.problem.targetChanged" ||
    problem.key === "scenarios.refresh.problem.moved"
  );
}

/**
 * The conflict dialog's work: the choice and text per conflict as the dialog opened them
 * (`initial`) and now (`states`), the edits of merged files, and each conflict's target text
 * (`targets`, the comparison's other side when a conflict merges cleanly on new heads).
 */
export interface RefreshWork {
  readonly initial: ConflictStates;
  readonly states: ConflictStates;
  readonly mergedFiles: MergedFileStates;
  readonly targets: Readonly<Record<string, string | null>>;
}

/**
 * The work of earlier heads on the conflicts of new heads ("Meine Entscheidungen behalten"). Only
 * what the user changed in the dialog carries over, never a text of the old heads they left as
 * it was (it would overwrite what the new merge brings):
 * - an edit is a text other than the one it started from (an emptied file is one, a file put
 *   back to its start is none), and its start goes with it (`start`, `merged`);
 * - a path that still conflicts keeps a changed choice (where the new conflict offers it) and an
 *   edited text; an unchanged one starts at the new `initial`;
 * - an edited text of a path that no longer conflicts becomes an edit of the merge result,
 *   compared with the old conflict's target text until a preview offers the new one;
 * - an edited merged file stays an edit, or, where it now conflicts, becomes that conflict's edit
 *   (one resolution per path; a conflict without an edit, a diagram or a binary file, starts at
 *   `initial`).
 * The gate checks all of it again on the new heads.
 */
export function carryOverWork(
  work: RefreshWork,
  conflicts: readonly ProposalConflict[],
  initial: ConflictStates,
): RefreshWork {
  const byPath = new Map(conflicts.map((conflict) => [conflict.path, conflict]));
  const states: Record<string, ConflictState> = { ...initial };
  const mergedFiles: Record<string, MergedFileState> = {};
  const targets = Object.fromEntries(conflicts.map((conflict) => [conflict.path, conflict.target]));
  for (const [path, file] of Object.entries(work.mergedFiles)) {
    if (file.choice !== "edit" || !isEditedMergedFile(file)) continue;
    const conflict = byPath.get(path);
    if (conflict === undefined) mergedFiles[path] = file;
    else if (conflictChoices(conflict).includes("edit")) {
      states[path] = { choice: "edit", text: file.text, start: file.merged };
    }
  }
  for (const [path, state] of Object.entries(work.states)) {
    const before = work.initial[path];
    const choiceChanged = state.choice !== before?.choice;
    const textChanged = isEditedConflict(state, before);
    if (!choiceChanged && !textChanged) continue;
    const start = state.start ?? before?.text ?? "";
    const conflict = byPath.get(path);
    if (conflict !== undefined) {
      if (state.choice === undefined || !conflictChoices(conflict).includes(state.choice)) continue;
      states[path] = textChanged
        ? { choice: state.choice, text: state.text, start }
        : { choice: state.choice, text: initial[path]?.text ?? state.text };
    } else if (state.choice === "edit" && textChanged && mergedFiles[path] === undefined) {
      mergedFiles[path] = {
        choice: "edit",
        merged: start,
        target: work.targets[path] ?? null,
        text: state.text,
      };
    }
  }
  return { initial, states, mergedFiles, targets };
}

// --- The gate's verdict before sending -----------------------------------------------

/**
 * What the conflict dialog shows beside its gate line, from the refresh preview
 * (`previewRefresh`, the server's dry run of the same body; the browser cannot compile the merge
 * result, git merges clean parts inside a file):
 * - `waiting`: a file still waits for a choice, holds markers or is not valid Unicode, so nothing
 *   can be checked yet;
 * - `checking`: the preview runs, or waits for an edit to settle;
 * - `ok`: no new errors (the OK chip, as on the Proposal design);
 * - `errors`: the errors that would refuse the refresh (the error chip, the note names them);
 * - `unavailable`: the preview failed (network, server error), so the refresh checks on sending;
 * - `refused`: the preview was refused as the refresh would be (a moved head reloads the page).
 */
export type RefreshVerdict =
  | { readonly kind: "waiting" }
  | { readonly kind: "checking" }
  | { readonly kind: "ok"; readonly preview: GateVerdict }
  | {
      readonly kind: "errors";
      readonly preview: GateVerdict;
      readonly errors: readonly Diagnostic[];
    }
  | { readonly kind: "unavailable" }
  | { readonly kind: "refused"; readonly problem: RefreshProblem };

/**
 * The verdict of the dialog's current choices: `ready` (every file resolved, no markers),
 * `settled` (the preview asked is for the current choices, not an earlier text), and the
 * preview's answer or refusal, read as a refusal of the subject's refresh (`problemOf`; by
 * default a proposal's into `target`).
 */
export function refreshVerdict(
  input: {
    readonly ready: boolean;
    readonly settled: boolean;
    readonly preview: GateVerdict | undefined;
    readonly error: unknown;
  },
  target: string,
  problemOf: (error: unknown) => RefreshProblem = (error) => refreshProblem(error, target),
): RefreshVerdict {
  if (!input.ready) return { kind: "waiting" };
  if (!input.settled) return { kind: "checking" };
  if (input.error !== null && input.error !== undefined) {
    const problem = problemOf(input.error);
    if (
      problem.key === "proposals.actions.problem.network" ||
      problem.key === "proposals.actions.problem.failed"
    ) {
      return { kind: "unavailable" };
    }
    return { kind: "refused", problem };
  }
  const { preview } = input;
  if (preview === undefined) return { kind: "checking" };
  if (preview.canRefresh) return { kind: "ok", preview };
  return { kind: "errors", preview, errors: preview.introducedErrors };
}

/** How many of the new errors the dialog's note names; the rest it counts. */
export const NAMED_ERRORS = 5;
