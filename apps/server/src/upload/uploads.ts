import {
  type ApiErrorCode,
  type CommitUploadResponse,
  type FileChange,
  type FileChanges,
  type ProposalSummary,
  refKind,
  type UploadPreview,
  type UploadRequest,
} from "@c4visual/api-contract";
import { type CompanyModel, caseFoldedPath, diff, isDocumentPath } from "@c4visual/model";
import type { Signature } from "@c4visual/workspace";
import {
  authorizeChange,
  type Principal,
  type PrincipalSource,
  principalFromAuth,
  TOKEN_SCOPES,
  type Transport,
} from "../auth/permissions.ts";
import { refusalDetails, refusalMessage } from "../auth/refusal-messages.ts";
import { hasRole } from "../auth/roles.ts";
import type { UploadConfig } from "../config.ts";
import { ApiProblem } from "../errors.ts";
import { workspacePaths } from "../model/documents.ts";
import type { ModelService, OverlayFile } from "../model/model-service.ts";
import { elementChanges, previewNames } from "../model/preview-names.ts";
import type { ProposalService } from "../proposals/proposal-service.ts";
import { addedElementReferences, reviewAddedElements } from "../proposals/review-additions.ts";
import { caseTwinOf } from "../write/case-twins.ts";
import { requireGate } from "../write/gate.ts";
import {
  type ExtractedUpload,
  extractUpload,
  type InvalidUploadReason,
  invalid,
  type SkippedDocument,
} from "./extract.ts";
import type { StagedUpload, StagedUploads } from "./staged-uploads.ts";

export interface UploadDependencies {
  readonly models: ModelService;
  readonly staged: StagedUploads;
  readonly limits: UploadConfig;
  /** Proposes uploads and adds them to proposals: the one writer of `proposal/*` (ADR-0023). */
  readonly proposals: ProposalService;
}

/**
 * The caller: user id, role and keyuser departments (department scope), token scopes and id. An
 * `AuthContext` or a `Principal` fits.
 */
export type Uploader = PrincipalSource;

/** Uploads are REST endpoints (overview §7). */
const UPLOAD_TRANSPORT: Transport = "rest";

const EMPTY_MODEL: CompanyModel = { elements: {} };

/**
 * `authorizeChange` for `action` of `paths` onto `ref` over REST (ADR-0021): a direct commit by
 * an expert or admin onto `main` or a scenario, or a proposal with `ref` as its target by a
 * keyuser within their departments (experts anywhere); safe workspace paths; a token with the
 * action's scope.
 *
 * Staging writes nothing, so its route needs only the `read` scope (ADR-0024: previews that write
 * nothing); `checkScope: false` checks role, ref and paths and leaves the token scope to the next
 * step ({@link commitUpload}, {@link proposeUpload}), so a `[read]` and a `[read, propose]` token
 * get the same answer from the access hook and from staging.
 *
 * @throws ApiProblem `forbidden` with `details.reason`
 */
function authorizeUpload(
  uploader: Uploader,
  action: "commit" | "propose",
  ref: string,
  paths: readonly string[],
  options: { readonly checkScope: boolean },
): void {
  const verdict = authorizeChange(principalOf(uploader, options), {
    action,
    target: ref,
    paths,
    transport: UPLOAD_TRANSPORT,
  });
  if (!verdict.allowed) {
    throw new ApiProblem(
      "forbidden",
      refusalMessage(verdict.reason, "upload", { action, target: ref }),
      refusalDetails(verdict.reason, action),
    );
  }
}

/** The uploader as a REST principal; without `checkScope`, with every token scope. */
function principalOf(uploader: Uploader, options: { readonly checkScope: boolean }): Principal {
  const source = options.checkScope ? uploader : { ...uploader, scopes: TOKEN_SCOPES };
  return principalFromAuth(source, UPLOAD_TRANSPORT);
}

/**
 * The step an upload onto `main` or a scenario is staged for, so that staging checks its rights:
 * experts and admins may commit it, everyone else proposes it (ADR-0021).
 */
function nextAction(uploader: Uploader): "commit" | "propose" {
  return uploader.role !== null && hasRole(uploader.role, "expert") ? "commit" : "propose";
}

/**
 * The stage check of an upload onto a proposal ref: an open proposal on that branch (a missing
 * branch is `ref_not_found`, a branch without one `proposal_not_found`) and the rights of an
 * append (`ProposalService.authorizeAppend`: its author or a reviewer, in scope together with
 * what the proposal already changes), without the token scope. Returns the proposal's number.
 *
 * @throws ApiProblem `ref_not_found`, `proposal_not_found`, `proposal_not_open`, `forbidden`,
 *   `proposal_changed` (the proposal branch is gone), `proposal_head_missing` (its branch and its
 *   head commit are gone after a partial restore)
 */
async function authorizeProposalUpload(
  deps: UploadDependencies,
  uploader: Uploader,
  ref: string,
  paths: readonly string[],
): Promise<number> {
  const label = (await deps.proposals.refLabels()).get(ref);
  if (label === undefined) {
    if ((await deps.models.resolve(ref)) === null) {
      throw new ApiProblem("ref_not_found", `No branch ${ref}`);
    }
    throw new ApiProblem("proposal_not_found", `No open proposal on ${ref}`);
  }
  await deps.proposals.authorizeAppend({
    principal: principalOf(uploader, { checkScope: false }),
    transport: UPLOAD_TRANSPORT,
    number: label.number,
    paths,
  });
  return label.number;
}

/** Uploads only add or replace files, so an overlay of an upload has no deletions. */
function uploadFiles(files: readonly OverlayFile[]): { path: string; change: FileChange }[] {
  return files.flatMap((file) =>
    file.change === "deleted" ? [] : [{ path: file.path, change: file.change }],
  );
}

/**
 * The upload without the documents whose path differs only in letter case from another file of the
 * upload or of the branch (`base`): each is left out as `name`, as every document that cannot be
 * stored is (ADR-0049).
 */
function withoutDocumentTwins(
  extracted: ExtractedUpload,
  base: readonly string[],
): ExtractedUpload {
  const documents = [...extracted.files.keys()].filter(isDocumentPath);
  if (documents.length === 0) return extracted;
  // Every spelling of each folder and file, by its folded name (`findCaseTwin`'s rule, in one pass).
  const spellings = new Map<string, Set<string>>();
  const prefixes = (path: string) =>
    path.split("/").map((_, index, segments) => segments.slice(0, index + 1).join("/"));
  const add = (path: string) => {
    for (const prefix of prefixes(path)) {
      const folded = caseFoldedPath(prefix);
      const known = spellings.get(folded);
      if (known === undefined) spellings.set(folded, new Set([prefix]));
      else known.add(prefix);
    }
  };
  for (const path of base) add(path);
  for (const path of extracted.files.keys()) if (!isDocumentPath(path)) add(path);
  const files = new Map(extracted.files);
  const twins: SkippedDocument[] = [];
  for (const path of documents) {
    const known = (prefix: string) => spellings.get(caseFoldedPath(prefix));
    if (prefixes(path).some((prefix) => [...(known(prefix) ?? [])].some((one) => one !== prefix))) {
      files.delete(path);
      twins.push({ path, reason: "name" });
    } else add(path);
  }
  if (twins.length === 0) return extracted;
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    files,
    ignored: [...extracted.ignored, ...twins.map(({ path }) => path)].sort(compare),
    skippedDocuments: [...extracted.skippedDocuments, ...twins].sort((a, b) =>
      compare(a.path, b.path),
    ),
  };
}

/**
 * Stages an upload onto a branch (overview §7): unpack and check it, authorize the next step
 * (onto `main` or a scenario: a commit for experts and admins, a proposal for keyusers; onto a
 * proposal ref: an append to it), lay it over the branch's tree (a missing `main` is the empty
 * tree), compile, run the write gate and diff against the branch, and keep it for
 * {@link commitUpload} or {@link proposeUpload}. Nothing is written to git.
 *
 * A changed file whose path differs only in letter case from another file of the upload or of the
 * branch, in its name or a folder, is `invalid_upload` (`unsafe-path`); a document is left out
 * instead.
 *
 * `expectedBase`, when given, is the head the caller requires the branch to have (`null`: the
 * branch must not exist yet): another head is 409 `ref_changed` (`{ ref, expected, actual }`),
 * before anything is staged. The demo load stages each commit on the head its previous step left
 * (`loadDemo`), so it never lays its files over a commit another write made meanwhile; the commit
 * then swaps on that same head ({@link commitUpload}).
 *
 * @throws ApiProblem `invalid_upload`, `payload_too_large`, `forbidden` (`authorizeChange`),
 *   `ref_not_found`, `ref_changed` (only with `expectedBase`), `proposal_not_found`,
 *   `proposal_not_open`, `proposal_changed` (the proposal branch went away while its rights were
 *   checked), `proposal_head_missing` (its branch and its head commit are gone after a partial
 *   restore)
 */
export async function stageUpload(
  deps: UploadDependencies,
  input: {
    readonly uploader: Uploader;
    readonly ref: string;
    readonly request: UploadRequest;
    readonly expectedBase?: string | null;
  },
): Promise<UploadPreview> {
  const { uploader, ref } = input;
  const unpacked = extractUpload(input.request, deps.limits);
  const extracted = withoutDocumentTwins(
    unpacked,
    await deps.models
      .resolve(ref)
      .then((commit) => (commit === null ? [] : deps.models.paths(commit))),
  );
  const paths = [...extracted.files.keys()];
  let proposal: number | undefined;
  if (refKind(ref) === "proposal") {
    proposal = await authorizeProposalUpload(deps, uploader, ref, paths);
  } else {
    authorizeUpload(uploader, nextAction(uploader), ref, paths, { checkScope: false });
  }

  const baseCommit = await deps.models.resolve(ref);
  if (baseCommit === null && ref !== "main") {
    throw new ApiProblem("ref_not_found", `No branch ${ref}`);
  }
  if (input.expectedBase !== undefined && baseCommit !== input.expectedBase) {
    throw new ApiProblem("ref_changed", `${ref} moved meanwhile`, {
      ref,
      expected: input.expectedBase,
      actual: baseCommit,
    });
  }
  const upload: FileChanges = {
    upsert: [...extracted.files].map(([path, content]) => ({ path, content })),
    delete: [],
  };
  const overlay = await deps.models.compileOverlay(baseCommit, upload);
  if (overlay === null) throw new ApiProblem("ref_not_found", `No branch ${ref}`);

  const changed = new Set(
    overlay.changes.filter((file) => file.change !== "unchanged").map((file) => file.path),
  );
  const changes: FileChanges = {
    upsert: upload.upsert.filter((file) => changed.has(file.path)),
    delete: [],
  };
  // Two files of the upload, or one and a file of the branch, that differ only in letter case:
  // refused at the check as the upload's other path problems are, not only when the
  // staged upload is committed (`commitFiles`). Files equal to the branch's write nothing.
  const twin = caseTwinOf(changes, workspacePaths(overlay));
  if (twin !== undefined) {
    throw invalid(
      "unsafe-path",
      `Path differs only in letter case from ${twin.twin}: ${twin.path}`,
      twin.path,
    );
  }
  const { diagnostics } = overlay.result;
  const files = uploadFiles(overlay.changes);
  const staged = deps.staged.add({
    ref,
    ...(proposal === undefined ? {} : { proposal }),
    userId: uploader.userId,
    baseCommit: overlay.baseCommit,
    changes,
    files,
    // Not the tree: what a commit or a proposal reads of the compile.
    compiled: {
      baseCommit: overlay.baseCommit,
      changes: overlay.changes,
      gate: overlay.gate,
      result: overlay.result,
    },
  });
  const before = overlay.base?.model ?? EMPTY_MODEL;
  const modelDiff = diff(before, overlay.result.model);
  const elements = elementChanges(modelDiff);
  // The proposal review's bounded carrier for the same staged "to" model.
  const addedElements = reviewAddedElements(overlay.result.model, modelDiff.added);
  const { gate } = overlay;
  return {
    id: staged.id,
    ref,
    baseCommit: overlay.baseCommit,
    expiresAt: new Date(staged.expiresAt).toISOString(),
    files,
    ignored: [...extracted.ignored],
    ...(extracted.skippedDocuments.length === 0
      ? {}
      : { skippedDocuments: [...extracted.skippedDocuments] }),
    diagnostics: [...diagnostics],
    // What a refused commit or proposal names (`requireGate`), and the whole delta beside it.
    introduced: [...gate.introducedErrors],
    delta: { introduced: [...gate.delta.introduced], resolved: [...gate.delta.resolved] },
    elements,
    diff: modelDiff,
    addedElements,
    // The resolved findings are the branch's: their targets are named from it.
    ...previewNames(
      before,
      overlay.result.model,
      elements,
      [...diagnostics, ...gate.delta.resolved],
      addedElementReferences(overlay.result.model, addedElements),
    ),
    canCommit: gate.passes && changes.upsert.length > 0,
  };
}

/**
 * Commits a staged upload with compare-and-swap on the staged base commit, origin `upload`. The
 * staged compile becomes the cached result of the new commit. The upload is used up by a commit
 * or a conflict; refusals before the write (new errors, nothing to commit, scope) keep it.
 *
 * @throws ApiProblem `upload_not_found`, `compile_errors` (`details.introduced`: the errors the
 *   upload introduces; inherited ones don't block), `invalid_upload` (nothing to commit),
 *   `forbidden`, `ref_changed`, `bad_request` (an upload staged onto a proposal ref)
 */
export async function commitUpload(
  deps: UploadDependencies,
  input: {
    readonly uploader: Uploader;
    readonly ref: string;
    readonly uploadId: string;
    readonly author: Signature;
    readonly message?: string | undefined;
  },
): Promise<CommitUploadResponse> {
  const { uploader, ref } = input;
  const staged = findStaged(deps, input);
  requireWritable(staged);
  if (staged.proposal !== undefined) {
    throw new ApiProblem("bad_request", "An upload onto a proposal is proposed, not committed");
  }
  authorizeUpload(
    uploader,
    "commit",
    ref,
    staged.changes.upsert.map((file) => file.path),
    { checkScope: true },
  );

  deps.staged.delete(staged.id);
  let result: Awaited<ReturnType<ModelService["commitFiles"]>>;
  try {
    result = await deps.models.commitFiles(
      {
        ref,
        expectedParent: staged.baseCommit,
        changes: staged.changes,
        author: input.author,
        message: input.message ?? defaultMessage(ref, staged.files),
        compiled: staged.compiled.result,
      },
      {
        origin: "upload",
        actor: {
          userId: uploader.userId,
          tokenId: uploader.tokenId ?? null,
          transport: UPLOAD_TRANSPORT,
        },
      },
    );
  } catch (error) {
    deps.staged.restore(staged);
    throw error;
  }
  if (result.status === "conflict") {
    throw new ApiProblem(
      "ref_changed",
      `${ref} moved since the upload was staged; stage it again`,
      {
        expected: result.expected,
        actual: result.actual,
      },
    );
  }
  return { ref, commit: result.commit, parent: staged.baseCommit };
}

/**
 * Refusals of a proposal that a staged upload can never pass: only staging again helps.
 * `proposal_head_missing` is not one: a restore of the proposal's branch or head commit can make
 * the same upload pass.
 */
const USED_UP: ReadonlySet<ApiErrorCode> = new Set(["proposal_changed", "proposal_not_open"]);

/**
 * Whether a refusal uses the staged upload up: one of {@link USED_UP}, or `invalid_changes`
 * `base-not-on-target` (the staged base is no longer on the target's history, for example a
 * scenario deleted and created again), which no retry of the same upload can pass.
 */
function usesUp(error: unknown): boolean {
  if (!(error instanceof ApiProblem)) return false;
  if (USED_UP.has(error.code)) return true;
  const details = error.details as { readonly reason?: unknown } | undefined;
  return error.code === "invalid_changes" && details?.reason === "base-not-on-target";
}

/**
 * Sends a staged upload for review (ADR-0021: KeyUsers always propose; ADR-0023: through
 * `ProposalService`, origin `upload`, the staged compile reused). Onto `main` or a scenario it
 * becomes a new proposal on the staged base (`title` required, `description` optional; a branch
 * that moved since staging makes the proposal stale, it is not refused). Onto a proposal ref it
 * is one more commit of that proposal with `expectedHead` = the staged head (`title` and
 * `description` refused: the proposal keeps its own). The service checks the scope again
 * (`authorizeChange` `propose`, with the caller's token scopes), the change set and the gate.
 * The upload is used up by the proposal or by a refusal it can never pass (`proposal_changed`,
 * `proposal_not_open`, `invalid_changes` `base-not-on-target`); other refusals keep it, also
 * `proposal_head_missing` (the proposal's branch and head commit are gone after a partial restore),
 * because restoring them can make the same upload pass.
 *
 * @throws ApiProblem `upload_not_found`, `bad_request` (title, description), `compile_errors`,
 *   `invalid_upload` (nothing to propose), `ref_not_found` (no commit on the branch yet: the
 *   first upload into an empty `main` is an Expert commit), `forbidden`, `proposal_not_found`,
 *   `proposal_not_open`, `proposal_changed`, `proposal_head_missing`, `invalid_changes`
 *   (`checkFileChanges`, `base-not-on-target`)
 */
export async function proposeUpload(
  deps: UploadDependencies,
  input: {
    readonly uploader: Uploader;
    readonly ref: string;
    readonly uploadId: string;
    readonly author: Signature;
    readonly title?: string | undefined;
    readonly description?: string | undefined;
    readonly message?: string | undefined;
  },
): Promise<ProposalSummary> {
  const { uploader, ref } = input;
  const staged = findStaged(deps, input);
  const number = staged.proposal;
  if (number !== undefined && (input.title !== undefined || input.description !== undefined)) {
    throw new ApiProblem(
      "bad_request",
      "A commit onto a proposal keeps its title and description; send neither",
    );
  }
  if (number === undefined && input.title === undefined) {
    throw new ApiProblem("bad_request", "A new proposal needs a title");
  }
  const baseCommit = staged.baseCommit;
  if (baseCommit === null) {
    throw new ApiProblem("ref_not_found", `${ref} has no commit yet; commit a first upload`);
  }
  requireWritable(staged);
  const acting = {
    principal: principalFromAuth(uploader, UPLOAD_TRANSPORT),
    transport: UPLOAD_TRANSPORT,
    author: input.author,
    changes: staged.changes,
    origin: "upload",
    message: input.message,
    staged: staged.compiled,
  } as const;

  deps.staged.delete(staged.id);
  try {
    if (number !== undefined) {
      return await deps.proposals.append({ ...acting, number, expectedHead: baseCommit });
    }
    return await deps.proposals.create({
      ...acting,
      target: ref,
      baseCommit,
      title: input.title ?? "",
      description: input.description,
    });
  } catch (error) {
    if (!usesUp(error)) deps.staged.restore(staged);
    throw error;
  }
}

/**
 * The caller's staged upload for `ref`.
 *
 * @throws ApiProblem `upload_not_found`
 */
function findStaged(
  deps: UploadDependencies,
  input: { readonly uploader: Uploader; readonly ref: string; readonly uploadId: string },
): StagedUpload {
  const staged = deps.staged.find(input.uploadId, input.ref, input.uploader.userId);
  if (staged === undefined) {
    throw new ApiProblem("upload_not_found", "Unknown or expired upload; stage it again");
  }
  return staged;
}

/**
 * The staged upload passes the write gate and has something to write.
 *
 * @throws ApiProblem `compile_errors` (`details.introduced`), `invalid_upload` (`no-changes`)
 */
function requireWritable(staged: StagedUpload): void {
  requireGate(staged.compiled.gate);
  if (staged.changes.upsert.length === 0) {
    const reason: InvalidUploadReason = "no-changes";
    throw new ApiProblem("invalid_upload", "The upload changes nothing", { reason });
  }
}

/** `Upload to main: 2 added, 1 modified`, then one line per file. */
function defaultMessage(ref: string, files: readonly OverlayFile[]): string {
  const added = files.filter((file) => file.change === "added");
  const modified = files.filter((file) => file.change === "modified");
  const counts = [
    ...(added.length > 0 ? [`${added.length} added`] : []),
    ...(modified.length > 0 ? [`${modified.length} modified`] : []),
  ];
  const lines = [...added, ...modified]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => `${file.change}: ${file.path}`);
  return [`Upload to ${ref}: ${counts.join(", ")}`, "", ...lines].join("\n");
}
