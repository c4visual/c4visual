import {
  checkFileChanges,
  type FileChanges,
  type FileChangesLimits,
  refKind,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import { type CompanyModel, type Diagnostic, diff, isDocumentPath } from "@c4visual/model";
import {
  type ChangedEntry,
  type FileSet,
  type QuarantineReader,
  WorkspaceError,
} from "@c4visual/workspace";
import {
  authorizeChange,
  normalizeWorkspacePath,
  type Principal,
  type RefusalReason,
} from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import type { OverlayCompile } from "../model/model-service.ts";
import { isAuthorOrReviewer, type PushedProposal } from "../proposals/proposal-service.ts";
import type { ProposalPushPlan } from "../proposals/push-plan.ts";
import {
  cut,
  DESCRIPTION_MAX,
  pushedProposalTexts,
  TITLE_MAX,
  titleLine,
} from "../proposals/push-texts.ts";
import { caseTwinOf } from "../write/case-twins.ts";

// The push rules (ADR-0024 "Push rules"), judged in `pre-receive` on the pushed objects in
// quarantine, before any ref moves: `main` and `scenario/*` (fast-forward, commit scope, the
// gate) and `proposal/*` (through ProposalService, ADR-0023: propose scope, no gate).

/**
 * The rules a push can break, named in the refusal (`(rule <name>)`). Stable names: Experts
 * search for them, and tests pin them.
 */
export const PUSH_RULES = [
  // The ref
  "tag",
  "unmanaged-ref",
  "delete",
  "non-fast-forward",
  "no-main",
  "scenario-not-from-main",
  // Proposal branches (ADR-0023 "Numbering and refs", ADR-0024)
  "proposal-number",
  "proposal-closed",
  "invalid-target",
  "unknown-target",
  "target-fixed",
  "proposal-not-from-target",
  "no-changes",
  // Who adds commits to an existing proposal (isAuthorOrReviewer, ADR-0017); also
  // authorizeChange's `role` on a proposal branch, without a number
  "proposal-role",
  "interview-proposal-role",
  // Who (authorizeChange: action commit, or propose on a proposal branch; transport git)
  "role",
  "token-scope",
  "forbidden",
  // What a FileChanges could express (ADR-0021)
  "symlink",
  "submodule",
  "unsafe-path",
  "not-workspace-file",
  "too-large",
  "document-too-large",
  "unreadable",
  // The "no new errors" gate (ADR-0021)
  "compile-errors",
] as const;

export type PushRule = (typeof PUSH_RULES)[number];

/** One line of a hook's stdin: `<old> <new> <ref>`, the zero id read as `null`. */
export interface RefUpdate {
  /** Full ref name, e.g. `refs/heads/main`. */
  readonly ref: string;
  /** `null`: the push creates the ref. */
  readonly old: string | null;
  /** `null`: the push deletes the ref. */
  readonly new: string | null;
}

/** A refused ref update and why. */
export interface PushRefusal {
  readonly ref: string;
  readonly rule: PushRule;
  /** The offending path (`symlink`, `submodule`, `unsafe-path`, `not-workspace-file`, …). */
  readonly path?: string;
  /** `authorizeChange`'s reason, for `forbidden`. */
  readonly reason?: RefusalReason;
  /**
   * `token-scope`: the scope the token lacks, the action's (`ACTION_SCOPE`): `commit` on `main`
   * and scenarios, `propose` on a proposal branch.
   */
  readonly scope?: "commit" | "propose";
  /** `too-large`: the limit exceeded, with both limits. */
  readonly limit?: "maxBytes" | "maxFiles";
  readonly limits?: FileChangesLimits;
  /** `compile-errors`: the errors the pushed tip introduces, sorted. */
  readonly introduced?: readonly Diagnostic[];
  /** The proposal of the branch (`proposal-closed`, `target-fixed`, `proposal-role`, …). */
  readonly number?: number;
  /** The proposal's target (`unknown-target`, `target-fixed`, `proposal-not-from-target`, …). */
  readonly target?: string;
}

/** An update that passed every rule: what post-receive needs once the ref moved. */
export type AcceptedUpdate = AcceptedBranchUpdate | AcceptedProposalUpdate;

/** An accepted update of `main` or a scenario. */
export interface AcceptedBranchUpdate {
  readonly kind: "branch";
  readonly update: RefUpdate;
  /** Short branch name: `main` or `scenario/<slug>`. */
  readonly branch: string;
  /** The commit the gate compared against: the old tip, the `main` commit a new scenario
   * branches from, or `null` (the empty tree: `main` of an empty repository). */
  readonly base: string | null;
  /** Every path that differs between `base` and the pushed tip, sorted. */
  readonly paths: readonly string[];
  /** The compile of the pushed tip, for the compile cache once the ref moved. */
  readonly compiled: CompileResult | null;
  /** What the update changes, printed once the ref moved (`acceptedMessages`). */
  readonly summary: PushSummary;
}

/** An accepted update of a proposal branch: `ProposalService.recordPush` records its plan. */
export interface AcceptedProposalUpdate {
  readonly kind: "proposal";
  readonly update: RefUpdate;
  /** Short branch name: `proposal/<slug>` or `proposal/<n>`. */
  readonly branch: string;
  /** The paths of the audit event: old tip → pushed tip (a new branch: merge base → tip). */
  readonly paths: readonly string[];
  readonly plan: ProposalPushPlan;
}

/** What an accepted update changes, base → tip: the line a push prints per moved ref. */
export interface PushSummary {
  /** Paths that differ between base and tip. */
  readonly files: number;
  /** Elements of the semantic diff (`diff` of `@c4visual/model`). */
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
  /** Errors of the base the tip no longer has. */
  readonly resolvedErrors: number;
  /** Warnings the tip introduces (they never block). */
  readonly introducedWarnings: number;
}

export type PushVerdict =
  | { readonly accepted: true; readonly updates: readonly AcceptedUpdate[] }
  | { readonly accepted: false; readonly refusals: readonly PushRefusal[] };

/**
 * What the rules read: the repository with the push's objects, `GitWorkspace.quarantined`, or
 * the repository itself when the push sent none (a delete, a new ref at a known commit: git then
 * makes no quarantine). The refs are those before the push.
 */
export type PushReader = Pick<
  QuarantineReader,
  | "resolve"
  | "readCommit"
  | "readFiles"
  | "documentPaths"
  | "readBlobs"
  | "blobSizes"
  | "changedEntries"
  | "mergeBase"
  | "isAncestor"
>;

/** What the push rules ask `ProposalService` about a pushed proposal branch. */
export interface PushProposals {
  /** The stored proposal of a branch, any status (`ProposalService.pushedProposal`). */
  pushedProposal(branch: string): Promise<PushedProposal | null>;
}

export interface PushContext {
  readonly reader: PushReader;
  /** Who pushes: the token's owner, its scopes, transport `git`. */
  readonly principal: Principal;
  /** The change-set limits of every channel (`C4V_UPLOAD_*`). */
  readonly limits: FileChangesLimits;
  /** `ModelService.compileOverlay`: base compile from the cache, the change laid over it. */
  readonly compileOverlay: (
    base: string | null,
    changes: FileChanges,
  ) => Promise<OverlayCompile | null>;
  /** The proposals of `proposal/*` branches. */
  readonly proposals: PushProposals;
  /** The push options git received (`git push -o <option>`), e.g. `target=scenario/erp-2027`. */
  readonly pushOptions?: readonly string[];
}

/** The push option that names a new proposal's target: `git push -o target=scenario/<slug>`. */
export const TARGET_OPTION = "target";

/** The target a push names for new proposals: none, one valid one, or something invalid. */
export type PushTarget = { readonly target: string | undefined } | { readonly invalid: true };

/**
 * The `target=<ref>` push option (ADR-0024): the target of the proposals a push
 * registers, `main` or `scenario/<slug>`; without one they target `main`. Several different
 * values, or another ref, are invalid. Other options are ignored.
 */
export function pushTarget(options: readonly string[]): PushTarget {
  const prefix = `${TARGET_OPTION}=`;
  const values = new Set(
    options
      .filter((option) => option.startsWith(prefix))
      .map((option) => option.slice(prefix.length)),
  );
  if (values.size === 0) return { target: undefined };
  const [target] = values;
  if (values.size > 1 || target === undefined) return { invalid: true };
  const kind = refKind(target);
  return kind === "main" || kind === "scenario" ? { target } : { invalid: true };
}

const EMPTY_MODEL: CompanyModel = { elements: {} };

/**
 * The summary of a gated change: the semantic diff of the base's model (the empty model for the
 * empty tree) and the tip's, and the gate's delta of resolved errors and introduced warnings.
 */
export function pushSummary(
  overlay: Pick<OverlayCompile, "base" | "result" | "gate">,
  files: number,
): PushSummary {
  const changes = diff(overlay.base?.model ?? EMPTY_MODEL, overlay.result.model);
  const { delta } = overlay.gate;
  return {
    files,
    added: changes.added.length,
    changed: changes.changed.length,
    removed: changes.removed.length,
    resolvedErrors: delta.resolved.filter((finding) => finding.severity === "error").length,
    introducedWarnings: delta.introduced.filter((finding) => finding.severity === "warning").length,
  };
}

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ZERO_ID = /^0+$/;
const HEADS = "refs/heads/";
const TAGS = "refs/tags/";
const SYMLINK_MODE = "120000";
const GITLINK_MODE = "160000";

/**
 * Parses the `<old> <new> <ref>` lines git writes to `pre-receive` and `post-receive`; `null` if
 * any line is malformed. The all-zero id stands for "none" (a created or deleted ref).
 */
export function parseRefUpdates(text: string): RefUpdate[] | null {
  const updates: RefUpdate[] = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const [old, next, ref, ...rest] = line.split(" ");
    if (
      old === undefined ||
      next === undefined ||
      ref === undefined ||
      rest.length > 0 ||
      !OBJECT_ID.test(old) ||
      !OBJECT_ID.test(next) ||
      !ref.startsWith("refs/")
    ) {
      return null;
    }
    updates.push({
      ref,
      old: ZERO_ID.test(old) ? null : old,
      new: ZERO_ID.test(next) ? null : next,
    });
  }
  return updates;
}

type UpdateVerdict =
  { readonly accepted: AcceptedUpdate } | { readonly refused: Omit<PushRefusal, "ref"> };

type Refused = { readonly refused: Omit<PushRefusal, "ref"> };

const refuse = (rule: PushRule, extra: Omit<PushRefusal, "ref" | "rule"> = {}): Refused => ({
  refused: { rule, ...extra },
});

/**
 * The rule of an `authorizeChange` refusal. `role` on a proposal branch (action `propose`) is
 * `proposal-role`: the `role` text names main and scenarios.
 */
function authorizationRule(reason: RefusalReason, action: "commit" | "propose"): PushRule {
  if (reason === "role") return action === "propose" ? "proposal-role" : "role";
  if (reason === "token-scope") return "token-scope";
  if (reason === "path") return "unsafe-path";
  return "forbidden";
}

function sameFiles(a: FileSet, b: FileSet): boolean {
  if (a.size !== b.size) return false;
  for (const [path, content] of a) if (b.get(path) !== content) return false;
  return true;
}

/**
 * Judges a push as a whole (ADR-0024): every update must pass, else the push is refused and
 * every refused ref is named with its rule. Per update of `main` or a scenario, in this order:
 *
 * 1. The ref: tags (`snapshot/*` included) and every ref but `main`, `scenario/<slug>` and
 *    `proposal/<id>` are refused; so is a delete.
 * 2. Ancestry: an update is a fast-forward of the old tip; a new scenario descends from `main`
 *    (base: their merge base, the `main` commit it branches from); a new `main` (an empty
 *    repository) is compared with the empty tree.
 * 3. `authorizeChange(principal, { action: commit, target, paths, transport: git })` on every
 *    path that differs between base and tip.
 * 4. The change must be one a `FileChanges` could express (ADR-0021): regular files only (no
 *    symlinks or submodules), readable UTF-8 workspace files on safe paths, the upload limits.
 *    An added or modified path must be one every checkout can create (`unsafe-path`): no
 *    Windows device name, none of `< > " | ? *`, no dot or space at the end of a name
 *    (`checkFileChanges`), and no case twin in the pushed tip (`caseTwinOf`). A deleted path is
 *    not checked, so a push can move such a file away.
 * 5. The gate compiles the tip against the base and refuses an introduced error. Only the tip
 *    is gated; a push carries no renamed keys. An accepted update carries its summary
 *    (`pushSummary`) for the lines post-receive prints. A base whose workspace files cannot be
 *    read (an unsupported file name, a file that is not UTF-8) refuses every push as
 *    `unreadable`, naming the file.
 *
 * A `proposal/<id>` branch follows the proposal rules instead ({@link judgeProposalUpdate}).
 */
export async function judgePush(
  updates: readonly RefUpdate[],
  context: PushContext,
): Promise<PushVerdict> {
  const accepted: AcceptedUpdate[] = [];
  const refusals: PushRefusal[] = [];
  const target = pushTarget(context.pushOptions ?? []);
  const sorted = [...updates].sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  for (const update of sorted) {
    const verdict = await judgeUpdate(update, context, target);
    if ("accepted" in verdict) accepted.push(verdict.accepted);
    else refusals.push({ ref: update.ref, ...verdict.refused });
  }
  return refusals.length === 0
    ? { accepted: true, updates: accepted }
    : { accepted: false, refusals };
}

/** The proposal branches (`proposal/<id>`, short names) among `updates`, sorted, each once. */
export function proposalBranches(updates: readonly RefUpdate[]): string[] {
  const branches = new Set<string>();
  for (const { ref } of updates) {
    if (!ref.startsWith(HEADS)) continue;
    const branch = ref.slice(HEADS.length);
    if (refKind(branch) === "proposal") branches.add(branch);
  }
  return [...branches].sort();
}

async function judgeUpdate(
  update: RefUpdate,
  context: PushContext,
  target: PushTarget,
): Promise<UpdateVerdict> {
  const { reader } = context;
  if (update.ref.startsWith(TAGS)) return refuse("tag");
  if (!update.ref.startsWith(HEADS)) return refuse("unmanaged-ref");
  const branch = update.ref.slice(HEADS.length);
  const kind = refKind(branch);
  if (kind === "proposal") return judgeProposalUpdate(update, branch, context, target);
  if (kind !== "main" && kind !== "scenario") return refuse("unmanaged-ref");
  if (update.new === null) return refuse("delete");
  const tip = update.new;

  let base: string | null;
  if (update.old !== null) {
    if (!(await reader.isAncestor(update.old, tip))) return refuse("non-fast-forward");
    base = update.old;
  } else if (kind === "scenario") {
    const main = await reader.resolve(`${HEADS}main`);
    if (main === null) return refuse("no-main");
    base = await reader.mergeBase(main, tip);
    if (base === null) return refuse("scenario-not-from-main");
  } else {
    base = null;
  }

  const entries: ChangedEntry[] = await reader.changedEntries(base, tip);
  const paths = entries.map((entry) => entry.path);
  const authorized = authorize(context.principal, "commit", branch, paths);
  if (authorized !== undefined) return authorized;
  const shaped = await changeOf(entries, tip, context);
  if ("refused" in shaped) return shaped;
  const { changes, files } = shaped;

  let overlay: OverlayCompile | null;
  try {
    overlay = await context.compileOverlay(base, changes);
  } catch (error) {
    // A deleted path the base's workspace files lack (the base had it as a symlink).
    if (error instanceof ApiProblem && error.code === "invalid_changes") {
      const path = (error.details as { path?: unknown } | undefined)?.path;
      return refuse("unreadable", typeof path === "string" ? { path } : {});
    }
    // The base itself cannot be read: it holds a workspace file with an unsupported name or one
    // that is not UTF-8 (a repository that got it past these rules). No push is gated against
    // it, also not one that removes the file (#354); the refusal names it, the name of a path
    // that is not UTF-8 as its lossy text (U+FFFD for each invalid byte).
    if (
      error instanceof WorkspaceError &&
      (error.code === "invalid-path" || error.code === "invalid-encoding")
    ) {
      const path = error.details.path;
      return refuse("unreadable", typeof path === "string" ? { path } : {});
    }
    throw error;
  }
  if (overlay === null) throw new Error(`base ${base} of ${update.ref} is missing`);
  if (!overlay.gate.passes) {
    return refuse("compile-errors", { introduced: overlay.gate.introducedErrors });
  }
  return {
    accepted: {
      kind: "branch",
      update,
      branch,
      base,
      paths,
      // The overlay is the tip's workspace (it changes workspace files only; its documents are the
      // base's with the pushed ones over them); cache it as such.
      compiled: sameFiles(overlay.files, files) ? overlay.result : null,
      summary: pushSummary(overlay, paths.length),
    },
  };
}

/**
 * `authorizeChange(principal, { action, target, paths, transport: git })`: `undefined` when
 * allowed, else the refusal with its rule (an unsafe path named, the lacking token scope named:
 * the action's).
 */
function authorize(
  principal: Principal,
  action: "commit" | "propose",
  target: string,
  paths: readonly string[],
): Refused | undefined {
  const authorization = authorizeChange(principal, { action, target, paths, transport: "git" });
  if (authorization.allowed) return undefined;
  const rule = authorizationRule(authorization.reason, action);
  const path =
    rule === "unsafe-path"
      ? paths.find((candidate) => normalizeWorkspacePath(candidate) !== candidate)
      : undefined;
  return refuse(rule, {
    ...(rule === "forbidden" ? { reason: authorization.reason } : {}),
    ...(rule === "token-scope" ? { scope: action } : {}),
    ...(path === undefined ? {} : { path }),
  });
}

/**
 * The change base → tip as a `FileChanges` (ADR-0021), or the rule it breaks: regular files only
 * (no symlinks or submodules), readable UTF-8 workspace files on safe paths, the upload limits;
 * every added or modified path one Windows can check out (`checkFileChanges`) and without a case
 * twin among the tip's workspace files (`caseTwinOf`), both `unsafe-path`.
 * An empty change set passes (a new scenario at main's commit, an empty commit).
 *
 * The size limits come first, before any file is read ({@link sizeProblem}): more changed paths
 * than `maxFiles`, or added and modified blobs whose sizes (`blobSizes`, without reading them)
 * add up to more than `maxBytes`, are `too-large`. The tip's files are read only then; its other
 * files are the base's, which the repository holds already.
 */
async function changeOf(
  entries: readonly ChangedEntry[],
  tip: string,
  context: PushContext,
): Promise<Refused | { readonly changes: FileChanges; readonly files: FileSet }> {
  for (const entry of entries) {
    if (entry.to?.mode === SYMLINK_MODE) return refuse("symlink", { path: entry.path });
    if (entry.to?.mode === GITLINK_MODE) return refuse("submodule", { path: entry.path });
  }
  const limit = await sizeProblem(entries, context);
  if (limit !== undefined) return tooLarge(limit, context.limits);
  let files: FileSet;
  try {
    files = await context.reader.readFiles(tip);
  } catch (error) {
    if (error instanceof WorkspaceError && error.code !== "git-failed") {
      const path = error.details.path;
      return refuse("unreadable", typeof path === "string" ? { path } : {});
    }
    throw error;
  }
  // The texts of the documents the push adds or changes (ADR-0049): each must be readable. The ones
  // it leaves alone are not read, so an old unreadable one refuses nothing.
  const documents = entries.filter((entry) => entry.status !== "D" && isDocumentPath(entry.path));
  const texts = await context.reader.readBlobs(
    documents.flatMap((entry) => (entry.to === undefined ? [] : [entry.to.oid])),
  );
  const documentText = (entry: ChangedEntry) => texts.get(entry.to?.oid ?? "") ?? null;
  for (const entry of documents) {
    // A name that is not UTF-8 reads with U+FFFD: written back, it would be another file.
    if (documentText(entry) === null || entry.path.includes("\ufffd")) {
      return refuse("unreadable", { path: entry.path });
    }
  }
  const changes: FileChanges = {
    upsert: entries
      .filter((entry) => entry.status !== "D")
      .map((entry) => ({
        path: entry.path,
        content: (isDocumentPath(entry.path) ? documentText(entry) : files.get(entry.path)) ?? "",
      })),
    delete: entries.filter((entry) => entry.status === "D").map((entry) => entry.path),
  };
  const problem = entries.length === 0 ? undefined : checkFileChanges(changes, context.limits);
  if (problem === undefined) {
    // `files` is the tip: the tree the change results in.
    const paths = documents.length === 0 ? [] : await context.reader.documentPaths(tip);
    const twin = caseTwinOf(changes, [...files.keys(), ...paths]);
    return twin === undefined ? { changes, files } : refuse("unsafe-path", { path: twin.path });
  }
  if (problem.code === "payload_too_large") {
    return tooLarge(problem.details.limit, {
      maxBytes: problem.details.maxBytes,
      maxFiles: problem.details.maxFiles,
    });
  }
  const { reason, path } = problem.details;
  const rule: PushRule =
    reason === "unsafe-path"
      ? "unsafe-path"
      : reason === "not-workspace-file"
        ? "not-workspace-file"
        : reason === "document-too-large"
          ? "document-too-large"
          : "unreadable";
  return refuse(rule, path === undefined ? {} : { path });
}

/** The `too-large` refusal of a change over `limit`, naming both limits. */
function tooLarge(limit: "maxBytes" | "maxFiles", limits: FileChangesLimits): Refused {
  return refuse("too-large", {
    limit,
    limits: { maxBytes: limits.maxBytes, maxFiles: limits.maxFiles },
  });
}

/**
 * The size limit a change base → tip certainly exceeds, judged before any file is read: more
 * paths than `maxFiles`, or added and modified blobs whose texts sum to more than `maxBytes` UTF-8
 * bytes (each path counts, also one that shares its blob with another, as `checkFileChanges`
 * counts the contents). A blob's size bounds its text from below ({@link minTextBytes}), so a
 * change `checkFileChanges` would pass is never refused here, and what is read stays within about
 * twice `maxBytes`. `undefined` within both.
 */
async function sizeProblem(
  entries: readonly ChangedEntry[],
  context: PushContext,
): Promise<"maxBytes" | "maxFiles" | undefined> {
  const { limits } = context;
  if (entries.length > limits.maxFiles) return "maxFiles";
  const blobs = entries.flatMap((entry) =>
    entry.status === "D" || entry.to === undefined ? [] : [entry.to.oid],
  );
  if (blobs.length === 0) return undefined;
  const sizes = await context.reader.blobSizes(blobs);
  let bytes = 0;
  for (const blob of blobs) {
    bytes += minTextBytes(sizes.get(blob) ?? 0);
    if (bytes > limits.maxBytes) return "maxBytes";
  }
  return undefined;
}

/** The UTF-8 byte-order mark's length, which reading a file drops (`decodeText`). */
const BOM_BYTES = 3;

/**
 * The fewest UTF-8 bytes the text of a blob of `size` bytes can have once read: reading drops a
 * byte-order mark and turns each CRLF into LF (`decodeText`), so at least half of the rest stays.
 */
function minTextBytes(size: number): number {
  return Math.max(0, Math.ceil((size - BOM_BYTES) / 2));
}

/** The push option that names a new proposal's title: `git push -o "title=CRM einführen"`. */
export const TITLE_OPTION = "title";
/** The push option that adds a line to a new proposal's description (`-o description=…`). */
export const DESCRIPTION_OPTION = "description";

/** The title and description a push's options name for the proposals it registers. */
export interface PushTexts {
  /** The last non-empty `title=` value, trimmed and cut to a title's length. */
  readonly title?: string;
  /** The `description=` values in order, one line each, cut to a description's length. */
  readonly description?: string;
}

/**
 * The `title=` and `description=` push options: the title and description of the
 * proposals a push registers, over what the commits give ({@link pushedTitle}). A push option is
 * one line (git refuses a line break in one), so the last non-empty `title=` wins, cut to 120
 * characters, and every `description=` adds one line, the whole cut to 4000. An empty `title=` is
 * skipped; an empty `description=` adds an empty line (a paragraph break), and `description=`
 * options that are all empty name nothing. Later pushes to an existing proposal ignore both
 * (the cheap safe default); the app's `editProposal` changes the texts
 * of an open proposal.
 */
export function pushTexts(options: readonly string[]): PushTexts {
  const values = (name: string) =>
    options
      .filter((option) => option.startsWith(`${name}=`))
      .map((option) => option.slice(name.length + 1).replace(/[\r\n]+/g, " "));
  const title = values(TITLE_OPTION)
    .map((value) => cut(value.trim(), TITLE_MAX).trim())
    .filter((value) => value !== "")
    .at(-1);
  const lines = values(DESCRIPTION_OPTION);
  const description = cut(lines.join("\n").trim(), DESCRIPTION_MAX);
  return {
    ...(title === undefined ? {} : { title }),
    ...(description === "" ? {} : { description }),
  };
}

/**
 * The title and description of a proposal a push registers: a branch of one commit on its merge
 * base takes that commit's subject and body (as a pull request of one commit does); otherwise,
 * or when the subject is empty, the title is the branch's slug and the description is empty.
 * The push options `title=` and `description=` ({@link pushTexts}) take the place of either.
 * Whatever they hold, the result satisfies the contract's `ProposalTitle` and
 * `ProposalDescription` (`pushedProposalTexts`: one line, no NUL, cut): a push accepted here is
 * recorded only after git moved the ref, when nothing can be refused any more.
 */
async function pushedTitle(
  reader: PushReader,
  slug: string,
  base: string,
  tip: string,
  named: PushTexts,
): Promise<{ readonly title: string; readonly description: string }> {
  const fromCommits = await commitTitle(reader, slug, base, tip);
  return pushedProposalTexts(`proposal/${slug}`, {
    title: named.title ?? fromCommits.title,
    description: named.description ?? fromCommits.description,
  });
}

/**
 * {@link pushedTitle} from the commits alone. git ends a line only at LF: a lone CR in the
 * subject (a tool that writes CR line ends) becomes a space, as a line break in a `title=`
 * option does. A NUL is dropped too (receive-pack's strict fsck refuses a commit that holds one,
 * `nulInCommit`; the texts do not rely on it).
 */
async function commitTitle(
  reader: PushReader,
  slug: string,
  base: string,
  tip: string,
): Promise<{ readonly title: string; readonly description: string }> {
  const commit = await reader.readCommit(tip);
  if (commit !== null && commit.parents.length === 1 && commit.parents[0] === base) {
    const [subject = "", ...body] = commit.message.split(/\r?\n/);
    const title = titleLine(subject);
    if (title !== "") {
      return { title, description: cut(body.join("\n").trim(), DESCRIPTION_MAX) };
    }
  }
  return { title: slug, description: "" };
}

/**
 * The rules of a `proposal/<id>` branch (ADR-0023, ADR-0024): the push goes through
 * `ProposalService`, which records it in `post-receive` (`ProposalService.recordPush`). In order:
 *
 * 1. No delete. A branch whose proposal is closed refuses every push (`proposal-closed`; its
 *    name stays taken). A branch without a proposal registers one, but only with a slug that has
 *    a letter: numbers come from the app (`proposal-number`).
 * 2. The target: the stored one; for a new proposal the `target=` push option (`main` or an
 *    existing `scenario/<slug>`, {@link pushTarget}), else `main`. An invalid option is
 *    `invalid-target`, a missing target branch `unknown-target`, an option that names another
 *    target than an existing proposal's `target-fixed`.
 * 3. The tip shares history with the target (`proposal-not-from-target`); the proposal's change
 *    is `changedPaths(mergeBase(target, tip), tip)`, so what came in from the target never counts.
 *    A new proposal must change something (`no-changes`).
 * 4. Its creator or a reviewer (expert, admin) updates an existing proposal
 *    (`proposal-role`), an interview proposal a reviewer only (`interview-proposal-role`;
 *    `isAuthorOrReviewer`, ADR-0017), and
 *    `authorizeChange(principal, { action: propose, target, paths, transport: git })` runs on that
 *    change (the token needs `propose`: `token-scope` names it; a role below `keyuser` is
 *    `proposal-role` without a number). It passes no `maintainedBy`: pushes stay path-limited
 *    (ADR-0026), so below `expert` a proposal holding a `setMaintainedBy` change in the
 *    catalog refuses every push (`forbidden`, `department`); the forms add to it.
 * 5. The change must be one a `FileChanges` could express, as on `main` ({@link changeOf}).
 *    There is no gate: the merge refuses errors (ADR-0024).
 *
 * The plan says whether the push creates the proposal, adds commits (a fast-forward of the old
 * tip) or restarts its review (a force push, ADR-0023). A new proposal's title and description
 * come from its commits or the `title=` and `description=` push options ({@link pushedTitle});
 * later pushes ignore those options.
 */
async function judgeProposalUpdate(
  update: RefUpdate,
  branch: string,
  context: PushContext,
  option: PushTarget,
): Promise<UpdateVerdict> {
  const { reader, principal } = context;
  if (update.new === null) return refuse("delete");
  const tip = update.new;
  const slug = branch.slice("proposal/".length);
  const stored = await context.proposals.pushedProposal(branch);
  if (stored !== null && stored.status !== "open") {
    return refuse("proposal-closed", { number: stored.number });
  }
  if (stored === null && !/[a-z]/.test(slug)) return refuse("proposal-number");
  if ("invalid" in option) return refuse("invalid-target");
  if (stored !== null && option.target !== undefined && option.target !== stored.target) {
    return refuse("target-fixed", { number: stored.number, target: stored.target });
  }
  const target = stored?.target ?? option.target ?? "main";
  const targetHead = await reader.resolve(HEADS + target);
  if (targetHead === null) return refuse("unknown-target", { target });
  const base = await reader.mergeBase(targetHead, tip);
  if (base === null) return refuse("proposal-not-from-target", { target });
  const entries = await reader.changedEntries(base, tip);
  if (stored === null && entries.length === 0) return refuse("no-changes", { target });
  const paths = entries.map((entry) => entry.path);
  if (stored !== null && !isAuthorOrReviewer(stored, principal)) {
    return refuse(stored.origin === "interview" ? "interview-proposal-role" : "proposal-role", {
      number: stored.number,
    });
  }
  const authorized = authorize(principal, "propose", target, paths);
  if (authorized !== undefined) return authorized;
  const shaped = await changeOf(entries, tip, context);
  if ("refused" in shaped) return shaped;

  const kind =
    stored === null
      ? "create"
      : update.old !== null && (await reader.isAncestor(update.old, tip))
        ? "commit"
        : "restart";
  const pushed =
    update.old === null
      ? paths
      : (await reader.changedEntries(update.old, tip)).map((entry) => entry.path);
  const { title, description } =
    stored === null
      ? await pushedTitle(reader, slug, base, tip, pushTexts(context.pushOptions ?? []))
      : { title: "", description: "" };
  return {
    accepted: {
      kind: "proposal",
      update,
      branch,
      paths: pushed,
      plan: {
        branch,
        old: update.old,
        head: tip,
        kind,
        number: stored?.number ?? null,
        target,
        base,
        paths,
        title,
        description,
      },
    },
  };
}
