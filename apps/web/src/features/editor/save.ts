import {
  type CommitChangesRequest,
  type CommitToProposalRequest,
  CompileErrorsDetails,
  type CreateProposalRequest,
  EditableRef,
  InvalidChangesDetails,
  type InvalidChangesReason,
  PayloadTooLargeDetails,
  ProposalNumber,
  ProposalRef,
  type RefInfo,
  type RefusalReason,
  ROUTES,
  refKind,
  roleAllows,
  type TokenScope,
  type UserRole,
  WritableRef,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import {
  type CompanyModel,
  type Diagnostic,
  type DiagnosticsDelta,
  diagnosticsDelta,
  diff,
  introducesErrors,
  type ModelDiff,
  type MovedPaths,
  type RenamedKeys,
} from "@c4visual/model";
import { z } from "zod";
import { ApiRequestError } from "../../lib/api";
import { refusalOf } from "../../lib/refusal";
import { HEAD_MISSING_KEY } from "../proposals/proposal-text";
import { comparable, writtenDocument } from "./store-documents";
import {
  changedPaths,
  fileChanges,
  hasFile,
  movedPaths,
  recordedMoves,
  textAt,
  type WorkingCopyStore,
} from "./working-copy-store";

/**
 * True if the editor offers "Speichern" at `ref`: the role may call `commitChanges` (expert,
 * admin) and the ref is one the editor writes (`EditableRef`): `main` and `scenario/*` through
 * `commitChanges`, proposal refs through `commitToProposal` (`saveTarget`); snapshots and
 * commit ids never. Only hides the action; the server decides (invariant 8).
 */
export function canSave(role: UserRole | null | undefined, ref: string): boolean {
  return roleAllows(ROUTES.commitChanges.role, role) && EditableRef.safeParse(ref).success;
}

/**
 * Where "Speichern" writes: a branch (`main`, `scenario/*`: `commitChanges`, and "Als Vorschlag
 * speichern" beside it creates a proposal against it) or an open proposal (`commitToProposal` on
 * its number).
 */
export type SaveTarget =
  | { readonly kind: "branch"; readonly ref: WritableRef }
  | { readonly kind: "proposal"; readonly ref: ProposalRef; readonly number: ProposalNumber };

/**
 * The save target at `ref` for `role` (`canSave`), or `undefined` when the editor saves
 * nothing there. A proposal ref needs its number: `RefInfo.proposal` from the ref list (also for
 * a git-pushed `proposal/<slug>`), else the number in an app proposal's `proposal/<n>`; a slug
 * without a registered number takes no save. The server decides (`proposal_not_found`,
 * `proposal_not_open`).
 */
export function saveTarget(
  role: UserRole | null | undefined,
  ref: string,
  refs: readonly RefInfo[] | undefined,
): SaveTarget | undefined {
  if (!canSave(role, ref)) return undefined;
  if (WritableRef.safeParse(ref).success) return { kind: "branch", ref };
  if (!ProposalRef.safeParse(ref).success) return undefined;
  const number = proposalNumberAt(ref, refs);
  return number === undefined ? undefined : { kind: "proposal", ref, number };
}

/**
 * The number of the proposal at a proposal ref: `RefInfo.proposal` from the ref list (also for a
 * git-pushed `proposal/<slug>`), else the number in an app proposal's `proposal/<n>`; `undefined`
 * for a slug without a registered number and for every other ref.
 */
export function proposalNumberAt(
  ref: string,
  refs: readonly RefInfo[] | undefined,
): ProposalNumber | undefined {
  if (!ProposalRef.safeParse(ref).success) return undefined;
  const registered = refs?.find((entry) => entry.name === ref)?.proposal?.number;
  if (registered !== undefined) return registered;
  const digits = /^proposal\/([1-9][0-9]{0,14})$/.exec(ref)?.[1];
  const number = ProposalNumber.safeParse(Number(digits));
  return digits !== undefined && number.success ? number.data : undefined;
}

/** True when the working copy has something to commit: an upsert or a delete. */
export function hasFileChanges(store: WorkingCopyStore): boolean {
  return changedPaths(store).length > 0;
}

/**
 * The keys the rename refactoring renamed, as the save bodies carry them: left out when none, so
 * the server's write gate maps the loaded commit's findings exactly as the save check did.
 */
function renamedKeysOf(store: WorkingCopyStore): { renamedKeys?: RenamedKeys } {
  return Object.keys(store.renamedKeys).length === 0 ? {} : { renamedKeys: store.renamedKeys };
}

/**
 * The editor's recorded moves, as the save bodies carry them (`recordedMoves`): left out
 * when none, so the server's write gate maps a moved and edited file's inherited findings exactly
 * as the save check did.
 */
function movedPathsOfStore(store: WorkingCopyStore): { movedPaths?: MovedPaths } {
  const moves = recordedMoves(store);
  return Object.keys(moves).length === 0 ? {} : { movedPaths: moves };
}

/**
 * The store as the save sends it: only the renamed keys whose old key the loaded commit declares
 * (`base`, its model). An F2 rename of an element the working copy created renames nothing of the
 * commit, and the server refuses such a pair (`renamedKeysProblem`: `from-not-declared`), so it
 * stays out; the rename itself is in the files. The same store when every pair stays.
 */
export function withCommitRenames(store: WorkingCopyStore, base: CompanyModel): WorkingCopyStore {
  const entries = Object.entries(store.renamedKeys);
  const kept = entries.filter(([from]) => Object.hasOwn(base.elements, from));
  if (kept.length === entries.length) return store;
  return { ...store, renamedKeys: Object.fromEntries(kept) as RenamedKeys };
}

/**
 * The body of `commitChanges` for the working copy (ADR-0021): its `FileChanges` on the loaded
 * commit, origin `editor`, the keys the rename refactoring renamed and the recorded moves (each
 * left out when none) and the message (left out when empty, so the server writes its default).
 */
export function saveRequest(store: WorkingCopyStore, message: string): CommitChangesRequest {
  const text = message.trim();
  return {
    expectedParent: store.base,
    changes: fileChanges(store),
    origin: "editor",
    ...renamedKeysOf(store),
    ...movedPathsOfStore(store),
    ...(text === "" ? {} : { message: text }),
  };
}

/**
 * The body of `commitToProposal` for the working copy on a proposal ref (ADR-0023): its
 * `FileChanges` on the loaded head (`expectedHead`, compare-and-swap: `proposal_changed`), origin
 * `editor`, the renamed keys and the recorded moves (left out when none) and the message (left
 * out when empty). A proposal branch always has a head.
 */
export function proposalCommitRequest(
  store: WorkingCopyStore,
  message: string,
): CommitToProposalRequest {
  if (store.base === null) throw new Error(`${store.ref} has no head to commit on`);
  const text = message.trim();
  return {
    expectedHead: store.base,
    changes: fileChanges(store),
    origin: "editor",
    ...renamedKeysOf(store),
    ...movedPathsOfStore(store),
    ...(text === "" ? {} : { message: text }),
  };
}

/** Longest proposal title (`ProposalTitle`, UTF-16 code units). */
export const PROPOSAL_TITLE_MAX = 120;

/**
 * The title of a proposal saved from the editor: the save dialog's message on one line, cut to
 * `PROPOSAL_TITLE_MAX` with "…" (never inside a surrogate pair); `fallback` when there is no
 * message. The Editor design's dialog has no title field (docs/design/README.md "Editor").
 */
export function proposalTitle(message: string, fallback: string): string {
  const line = message.replace(/\s+/g, " ").trim();
  const text = line === "" ? fallback.replace(/\s+/g, " ").trim() : line;
  if (text.length <= PROPOSAL_TITLE_MAX) return text;
  let cut = text.slice(0, PROPOSAL_TITLE_MAX - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/**
 * The body of `createProposal` for "Als Vorschlag speichern" (ADR-0021, ADR-0023): the working
 * copy's `FileChanges` on the loaded commit (`baseCommit`) against the branch it was loaded from,
 * origin `editor`, the renamed keys and the recorded moves (left out when none), the title
 * (`proposalTitle`), the message
 * as the commit message, and the whole message as the description when the title had to cut it.
 * An empty `main` has no commit to propose on (`canPropose`).
 */
export function createProposalRequest(
  store: WorkingCopyStore,
  target: WritableRef,
  message: string,
  fallbackTitle: string,
): CreateProposalRequest {
  if (store.base === null) throw new Error(`${target} has no commit to propose on`);
  const text = message.trim();
  const title = proposalTitle(text, fallbackTitle);
  const line = text.replace(/\s+/g, " ");
  return {
    title,
    ...(line !== "" && title !== line ? { description: text } : {}),
    target,
    baseCommit: store.base,
    changes: fileChanges(store),
    origin: "editor",
    ...renamedKeysOf(store),
    ...movedPathsOfStore(store),
    ...(text === "" ? {} : { message: text }),
  };
}

/**
 * True if the save dialog offers "Als Vorschlag speichern": the save writes a branch (on a
 * proposal ref the save already is a commit of the proposal) that has a commit to start from.
 */
export function canPropose(target: SaveTarget, store: WorkingCopyStore): boolean {
  return target.kind === "branch" && store.base !== null;
}

/** One side of the save check: a compiled model and its findings. */
export interface CompiledSide {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
}

/** The loaded side of an empty `main`: no elements, no findings. */
export const EMPTY_SIDE: CompiledSide = { model: { elements: {} }, diagnostics: [] };

/** What the save does to the model, as the dialog shows it before anything is written. */
export interface SaveCheck {
  /**
   * The semantic diff from the loaded commit to the working copy; an F2 rename of the
   * store's `renamedKeys` is one changed element under its new key.
   */
  readonly diff: ModelDiff;
  /** The findings delta, with the base findings mapped through the renamed keys and moves. */
  readonly delta: DiagnosticsDelta;
  /** The "no new errors" gate (ADR-0021) refuses: the change introduces an error. */
  readonly blocked: boolean;
}

/**
 * The client's run of the write gate (ADR-0021), the same rule as the server's: `diagnosticsDelta`
 * of the loaded commit's findings and the working copy's, with the store's `renamedKeys` and the
 * moves the gate counts (`movedPaths`: the recorded moves the save sends merged with the server's
 * `movedPathsOf` on the same `fileChanges`), and `introducesErrors` on it. The server checks
 * again.
 */
export function saveCheck(
  before: CompiledSide,
  after: CompiledSide,
  store: WorkingCopyStore,
): SaveCheck {
  const delta = findingsDelta(before, after, store);
  return {
    diff: diff(before.model, after.model, { renamedKeys: store.renamedKeys }),
    delta,
    blocked: introducesErrors(delta),
  };
}

/**
 * The findings delta from the loaded commit to the working copy, as the gate counts it: with the
 * store's `renamedKeys` and the moves of `movedPaths`. The save check and the editor's
 * diagnostics panel (editor-live-preview) share it.
 */
export function findingsDelta(
  before: CompiledSide,
  after: CompiledSide,
  store: WorkingCopyStore,
): DiagnosticsDelta {
  return diagnosticsDelta(before.diagnostics, after.diagnostics, {
    renamedKeys: store.renamedKeys,
    movedPaths: movedPaths(store),
  });
}

/**
 * The working copy after its save became `commit`: the saved files are the loaded ones now. Edits
 * made after the save started stay unsaved, and so do the moves and renamed keys recorded after it
 * (`laterMoves`, `laterRenamedKeys`); what the save sent is in the commit.
 */
export function committedStore(
  current: WorkingCopyStore,
  saved: WorkingCopyStore,
  commit: string,
): WorkingCopyStore {
  const kept = withSavedTexts(current, saved);
  const { moves, newFiles } = laterMoves(kept, saved);
  const { newFiles: _, ...rest } = kept;
  return {
    ...rest,
    base: commit,
    baseFiles: saved.files,
    ...(saved.documents === undefined ? {} : { baseDocuments: saved.documents }),
    moves,
    renamedKeys: laterRenamedKeys(current.renamedKeys, saved.renamedKeys),
    ...(Object.keys(newFiles).length === 0 ? {} : { newFiles }),
  };
}

/**
 * `current` with a text for each document that differs from the new commit. Only a "Verwerfen" while the
 * save ran leaves one without: back as loaded, its text never read (a document deleted unopened, or one
 * another person changed). It gets its own text if the save has that at another path, else the text the
 * save moved from its path, else it is as the commit has it: a change nobody can write is none.
 */
function withSavedTexts(current: WorkingCopyStore, saved: WorkingCopyStore): WorkingCopyStore {
  if (current.documents === undefined) return current;
  const documents = new Map(current.documents);
  const written = new Map(
    [...(saved.documents?.values() ?? [])].flatMap(({ id, text }) =>
      id === null || text === undefined ? [] : [[id, text] as const],
    ),
  );
  for (const { path, id, text } of current.documents.values()) {
    const committed = saved.documents?.get(path);
    if (text !== undefined || (committed !== undefined && committed.id === id)) continue;
    const to = saved.moves[path];
    const own =
      (id === null ? undefined : written.get(id)) ??
      (to === undefined ? undefined : textAt(saved, to));
    if (own !== undefined) documents.set(path, writtenDocument(path, own));
    else if (committed !== undefined) documents.set(path, committed);
    else documents.delete(path);
  }
  return { ...current, documents };
}

/**
 * The moves of `current` against the saved files: a file's path in the new commit → its path now.
 * For a file of the loaded commit that path is where the save moved it, else its loaded path; for
 * a new file the save added, where the save had it, found by the file's id (`newFiles`), so a file
 * created, deleted or moved at the same path before or after does not count for it. A file moved
 * back after the submit moves from the saved path to the earlier one. Only moves that still fit:
 * the new commit has the source, the working copy has the target and no longer the source. A new
 * file the save did not have stays new (`newFiles`, with its id).
 */
function laterMoves(
  current: WorkingCopyStore,
  saved: WorkingCopyStore,
): { readonly moves: MovedPaths; readonly newFiles: Readonly<Record<string, string>> } {
  const moves = new Map<string, string>();
  for (const [origin, to] of Object.entries(current.moves)) {
    moves.set(saved.moves[origin] ?? origin, to);
  }
  for (const [origin, at] of Object.entries(saved.moves)) {
    if (!Object.hasOwn(current.moves, origin) && hasFile(current, origin)) moves.set(at, origin);
  }
  const savedIds = saved.newFiles ?? {};
  const stillNew = new Map<string, string>();
  for (const [id, to] of Object.entries(current.newFiles ?? {})) {
    if (to === "") continue;
    if (!Object.hasOwn(savedIds, id)) stillNew.set(id, to);
    else if (savedIds[id] !== "") moves.set(savedIds[id] as string, to);
  }
  const kept = [...moves]
    .filter(
      ([from, to]) =>
        from !== to && hasFile(saved, from) && !hasFile(current, from) && hasFile(current, to),
    )
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const sortedNew = [...stillNew].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { moves: Object.fromEntries(kept), newFiles: Object.fromEntries(sortedNew) };
}

/**
 * The renamed keys of `current` against the saved ones: a rename the save sent is in the commit, a
 * later rename of its new key is a rename from that key (`a → b` saved, `a → c` now: `b → c`), a
 * rename back is one from the saved key to the loaded one, and other renames stay as they are.
 */
function laterRenamedKeys(current: RenamedKeys, saved: RenamedKeys): RenamedKeys {
  const later = new Map<string, string>();
  const savedTo = new Map<string, string>(Object.entries(saved));
  for (const [from, to] of Object.entries(current)) {
    const at = savedTo.get(from) ?? from;
    if (at !== to) later.set(at, to);
  }
  for (const [from, at] of savedTo) {
    if (!Object.hasOwn(current, from) && !later.has(at)) later.set(at, from);
  }
  const sorted = [...later].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(sorted) as RenamedKeys;
}

/**
 * Whether the answer to a save of `saved` still belongs to the page's working copy `current`:
 * the same ref and the same loaded commit. The answer may come after the dialog was
 * closed; by then the user may have switched the ref or rebased onto a newer head, and such an
 * answer changes nothing on the page.
 */
export function answersStore(
  current: WorkingCopyStore | undefined,
  saved: WorkingCopyStore,
): current is WorkingCopyStore {
  return current !== undefined && current.ref === saved.ref && current.base === saved.base;
}

function sameEntries(
  a: Iterable<readonly [string, string]>,
  b: Iterable<readonly [string, string]>,
): boolean {
  const left = [...a];
  const right = new Map(b);
  return left.length === right.size && left.every(([key, value]) => right.get(key) === value);
}

/**
 * Whether the working copy changed after `saved` was submitted: a file's text, a new,
 * deleted or moved file. Renamed keys follow the texts, so they are not compared.
 */
export function changedSince(current: WorkingCopyStore, saved: WorkingCopyStore): boolean {
  return (
    !sameEntries(
      comparable(current.files, current.documents),
      comparable(saved.files, saved.documents),
    ) || !sameEntries(Object.entries(current.moves), Object.entries(saved.moves))
  );
}

/**
 * The key of the save dialog's mutations on `ref`: a save goes on after the dialog
 * closed, and a dialog opened again meanwhile sees it pending (`useIsMutating`), so it cannot send
 * the same working copy a second time.
 */
export function editorSaveKey(ref: string, kind: "commit" | "propose"): readonly string[] {
  return ["editor", "save", ref, kind];
}

/**
 * `details` of `ref_changed` (`commitChanges`) and `proposal_changed` (`commitToProposal`): what
 * the client loaded, where the branch is.
 */
const RefChangedDetails = z.object({
  expected: z.string().nullable(),
  actual: z.string().nullable(),
});

export type RefChangedDetails = z.infer<typeof RefChangedDetails>;

/** Why a save failed, as the dialog shows it: an i18n key with its params. */
export interface SaveProblem {
  readonly key: ResourceKey<"ui">;
  readonly params: Readonly<Record<string, string | number>>;
  /**
   * The ref moved since the working copy was loaded (`ref_changed`): the rebase flow takes over,
   * with the commit the ref is at now when the server named it.
   */
  readonly refChanged?: { readonly actual: string | null };
  /** `compile_errors`: the errors the server found the change to introduce. */
  readonly introduced?: readonly Diagnostic[];
  /** `forbidden` for a token without a scope: the scope, named in the note (`scope.<name>`). */
  readonly scope?: TokenScope;
}

/**
 * `details.reason` of a 403 `forbidden` (`authorizeChange`, ADR-0021) → message, in the upload
 * dialog's words: its token-scope and department texts as they are, the
 * others for a save. `role` onto a proposal ref is the proposal's rule (its author or a reviewer
 * adds commits), `forbiddenProposalRole`.
 */
const FORBIDDEN: Readonly<Record<RefusalReason, ResourceKey<"ui">>> = {
  role: "editor.save.errors.forbiddenRole",
  department: "review.upload.errors.outsideScope",
  "token-scope": "review.upload.errors.forbiddenTokenScope",
  ref: "editor.save.errors.forbiddenRef",
  path: "editor.save.errors.forbiddenPath",
  transport: "editor.save.errors.forbiddenTransport",
};

/** A 403 `forbidden` at `ref`: the reason's own text; no reason, the general refusal. */
function forbiddenProblem(details: unknown, ref: string): SaveProblem {
  const { reason, scope } = refusalOf(details);
  if (reason === undefined) return problem("editor.save.errors.forbidden", { ref });
  if (reason === "role" && refKind(ref) === "proposal") {
    return problem("editor.save.errors.forbiddenProposalRole", { ref });
  }
  const found = problem(FORBIDDEN[reason], { ref });
  return scope === undefined ? found : { ...found, scope };
}

/** The params of a problem's text, its missing token scope named by its label. */
export function saveProblemParams(
  saveProblem: Pick<SaveProblem, "params" | "scope">,
  t: (key: `scope.${TokenScope}`) => string,
): Readonly<Record<string, string | number>> {
  return saveProblem.scope === undefined
    ? saveProblem.params
    : { ...saveProblem.params, scope: t(`scope.${saveProblem.scope}`) };
}

/** `details.reason` of `invalid_changes` → message. */
const INVALID_CHANGES: Readonly<Record<InvalidChangesReason, ResourceKey<"ui">>> = {
  "no-changes": "editor.save.errors.noChanges",
  "duplicate-path": "editor.save.errors.duplicatePath",
  "unsafe-path": "editor.save.errors.unsafePath",
  "not-workspace-file": "editor.save.errors.notWorkspaceFile",
  "missing-delete": "editor.save.errors.missingDelete",
  "base-not-on-target": "editor.save.errors.invalidChanges",
  "up-to-date": "editor.save.errors.noChanges",
  "not-unicode": "editor.save.errors.notUnicode",
  "invalid-renamed-key": "editor.save.errors.invalidRenamedKey",
  "invalid-moved-path": "editor.save.errors.invalidMovedPath",
  "document-too-large": "editor.save.errors.documentTooLarge",
};

const MIB = 1024 * 1024;

function problem(
  key: ResourceKey<"ui">,
  params: Readonly<Record<string, string | number>> = {},
): SaveProblem {
  return { key, params };
}

/**
 * The message for a failed save at `ref`: `commitChanges`, `commitToProposal` or `createProposal`.
 * A proposal whose head commit is gone after a partial restore (404 `proposal_head_missing`) gets
 * `HEAD_MISSING_KEY`, with no reload: reloading or saving again cannot bring the head back, an
 * admin must restore the backup. Anything unexpected is `failed`.
 */
export function saveProblem(
  error: unknown,
  ref: string,
  save: "commit" | "propose" = "commit",
): SaveProblem {
  if (!(error instanceof ApiRequestError)) return problem("editor.save.errors.failed");
  switch (error.code) {
    case "ref_changed":
    // A proposal head moved (commitToProposal): the same reload, with the proposal's new head.
    case "proposal_changed": {
      const details = RefChangedDetails.safeParse(error.details);
      const actual = details.success ? details.data.actual : null;
      return {
        ...problem("editor.save.errors.refChanged", { ref }),
        refChanged: { actual },
      };
    }
    case "compile_errors": {
      const details = CompileErrorsDetails.safeParse(error.details);
      const introduced = details.success ? details.data.introduced : [];
      return {
        ...problem("editor.save.errors.compileErrors"),
        introduced,
      };
    }
    case "forbidden":
      return forbiddenProblem(error.details, ref);
    case "ref_not_found":
      return problem("editor.save.errors.refNotFound", { ref });
    case "proposal_not_found":
      return problem("editor.save.errors.proposalNotFound", { ref });
    case "proposal_not_open":
      return problem("editor.save.errors.proposalNotOpen", { ref });
    case "proposal_head_missing":
      return problem(HEAD_MISSING_KEY);
    case "invalid_changes": {
      const details = InvalidChangesDetails.safeParse(error.details);
      if (!details.success) return problem("editor.save.errors.invalidChanges");
      const { reason, path, from, to, check } = details.data;
      // A rename onto a key the loaded commit still declares (`b` deleted and `a` renamed to `b`
      // in one save): the server takes it only in two saves.
      const key =
        reason === "invalid-renamed-key" && check === "to-declared-before"
          ? "editor.save.errors.renamedKeyTaken"
          : INVALID_CHANGES[reason];
      return problem(key, {
        ref,
        path: path ?? "",
        ...(reason === "invalid-renamed-key" ? { from: from ?? "", to: to ?? "" } : {}),
      });
    }
    case "payload_too_large": {
      const details = PayloadTooLargeDetails.safeParse(error.details);
      if (!details.success) return problem("editor.save.errors.tooLarge");
      return details.data.limit === "maxBytes"
        ? problem("editor.save.errors.tooLargeBytes", {
            max: Math.max(1, Math.floor(details.data.maxBytes / MIB)),
          })
        : problem("editor.save.errors.tooManyFiles", { max: details.data.maxFiles });
    }
    case "network_error":
      return problem("editor.save.errors.network");
    case "outcome_unknown":
      return save === "commit"
        ? problem("editor.save.errors.commitUnknown", { ref })
        : problem("shell.unknown.proposal");
    default:
      return problem("editor.save.errors.failed");
  }
}
