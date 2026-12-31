import { createHash } from "node:crypto";
import {
  type CommitEditsResponse,
  checkFileChanges,
  type EditFileChange,
  type EditPreview,
  type EditsChangedDetails,
  type FileChanges,
  type FileChangesLimits,
  type ForbiddenDetails,
  type InvalidEditDetails,
  type Origin,
  type ProposalOrigin,
  type ProposalSummary,
  refKind,
} from "@c4visual/api-contract";
import type { AppliedOperations, CompileResult } from "@c4visual/engine";
import {
  contentIdOf,
  type DocumentList,
  diff,
  documentFileOf,
  type EditOperation,
  type ElementKey,
  type FileSet,
  isDocumentPath,
  isElementKey,
  movedPathsOf,
} from "@c4visual/model";
import { type Signature, toStoredText } from "@c4visual/workspace";
import {
  authorizeChange,
  type ChangeAction,
  type MaintainedByChange,
  type Principal,
  TOKEN_SCOPES,
  type Transport,
} from "../auth/permissions.ts";
import { refusalDetails, refusalMessage } from "../auth/refusal-messages.ts";
import { hasRole } from "../auth/roles.ts";
import { ApiProblem } from "../errors.ts";
import { comparableFiles, documentMark, workspacePaths } from "../model/documents.ts";
import type { CompiledFiles, ModelService, OverlayFile } from "../model/model-service.ts";
import { elementChanges, previewNames } from "../model/preview-names.ts";
import { scopeOf } from "../proposals/paths.ts";
import type {
  ProposalRequest,
  ProposalService,
  StagedCompile,
} from "../proposals/proposal-service.ts";
import { requireGate, type WriteGate, writeGate } from "./gate.ts";
import {
  chosenFieldDepartment,
  type FieldContext,
  fieldListsOfChanges,
  fieldOperation,
  maintainedByOfPlan,
  maintainedDepartments,
} from "./maintained-by.ts";
import {
  type ReviewStatusLog,
  recordReviewStatusChanges,
  reviewStatusChanges,
  reviewStatusProcesses,
} from "./review-status-log.ts";

// The edit routes (ADR-0022 "Preview, re-plan, submit"): guided forms and review-queue actions
// send semantic edit operations, never text. `previewEdits` plans them on the ref's head and
// answers what they would do; `commitEdits` (Experts) re-plans on the current head and commits
// only the plan the Expert saw (same `planHash`); `proposeOperations` re-plans on the target's
// head and creates a change proposal. All take a `Principal` and the endpoint's transport, never a
// session.

export interface EditDependencies {
  readonly models: ModelService;
  /** Commits to a proposal ref are appended through it (ADR-0023). */
  readonly proposals: ProposalService;
  /** Limits of the planned change set: the upload limits (`C4V_UPLOAD_*`). */
  readonly limits: FileChangesLimits;
}

/** Who edits: the principal (`principalOf`) and the endpoint's transport (`transportOf`). */
export interface EditActing {
  readonly principal: Principal;
  readonly transport: Transport;
}

export interface PreviewEditsInput extends EditActing {
  /** `main`, `scenario/<slug>` or `proposal/<id>` (the contract's `EditableRef`). */
  readonly ref: string;
  readonly operations: readonly EditOperation[];
  /**
   * Generated files that come with the operations (the template `.bpmn` of "Neuer Prozess"):
   * planned, hashed and authorized with them.
   */
  readonly extraChanges?: FileChanges | undefined;
}

export interface CommitEditsInput extends PreviewEditsInput {
  /** The preview's `baseCommit`; the server re-plans on the current head whatever it is. */
  readonly expectedHead: string;
  /** The preview's `planHash`: only a re-plan with this hash is committed. */
  readonly planHash: string;
  readonly message?: string | undefined;
  readonly author: Signature;
}

export interface ProposeOperationsInput extends EditActing {
  readonly request?: ProposalRequest | undefined;
  /** The commit author: the user (or, the AI on the user's behalf). */
  readonly author: Signature;
  /** `main` or `scenario/<slug>`: the proposal's target. */
  readonly target: string;
  /**
   * The commit the client planned on (the preview's `baseCommit`): on the target's history. The
   * server re-plans on the target's current head whatever it is.
   */
  readonly base: string;
  readonly title: string;
  /** The "Nachricht an die IT": the proposal's description. */
  readonly note?: string | undefined;
  readonly operations: readonly EditOperation[];
  /** Generated files that come with the operations (the interview's BPMN draft). */
  readonly extraChanges?: FileChanges | undefined;
  /** Set by the endpoint: `form` or `review` (`editOrigin`) over REST, `interview` for the interview. */
  readonly origin: ProposalOrigin;
  /** What the origin refers to, e.g. the interview id. */
  readonly originRef?: string | undefined;
}

/** Operations planned on a commit: what a preview shows and a commit writes. */
export interface EditPlan {
  /** The commit the operations were planned on. */
  readonly head: string;
  /** The head's workspace files. */
  readonly files: FileSet;
  /** The head's Markdown files. */
  readonly documents: DocumentList;
  /** The head's compile (from the compile cache). */
  readonly base: CompileResult;
  readonly applied: AppliedOperations;
  /** The plan's `FileChanges`: written files (sorted) and deleted ones (sorted). */
  readonly changes: FileChanges;
  /** Every path the plan writes or deletes, sorted: what `authorizeChange` is asked about. */
  readonly paths: readonly string[];
  /** The "no new errors" gate of the plan (renamed keys and moved paths mapped). */
  readonly gate: WriteGate;
}

/** The review queue's operations (spec §14 steps 6-7): their commits carry origin `review`. */
const REVIEW_OPERATIONS: ReadonlySet<EditOperation["op"]> = new Set(["promoteLocal", "mapLocal"]);

/**
 * How often `commitEdits` re-plans after a compare-and-swap failure (the head moved between the
 * re-plan and the commit). Each retry commits only a re-plan with the previewed hash.
 */
export const EDIT_COMMIT_ATTEMPTS = 3;

/**
 * The origin of a commit from edit operations (ADR-0022): `review` when the batch contains a
 * review-queue action (`promoteLocal`, `mapLocal`), else `form`. Set by the server, never sent.
 */
export function editOrigin(operations: readonly EditOperation[]): "review" | "form" {
  return operations.some((operation) => REVIEW_OPERATIONS.has(operation.op)) ? "review" : "form";
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Plans `operations` on the commit `head` (ADR-0022): reads its files and its cached compile
 * (`ModelService.readCompiled`, the base of the findings delta), runs the engine's
 * `applyOperations` in the compile pool (`ModelService.applyOperations`: it links and
 * compiles the workspace, off the event loop) and the write gate on the result. Writes nothing.
 *
 * `extraChanges` (generated files such as the interview's BPMN draft or the template of "Neuer Prozess";
 * every write route and the preview take them) are applied after the operations and are part of the
 * plan's changes, compile and gate. They must not touch a path an operation plans
 * (`invalid_changes` `duplicate-path` with that path); callers check them with `checkFileChanges`
 * first.
 *
 * @throws ApiProblem `invalid_edit` (422, `InvalidEditDetails`) when a planner refuses an
 *   operation; `invalid_changes` (`duplicate-path`) for an extra change of a planned path
 */
export async function planEdits(
  models: ModelService,
  head: string,
  operations: readonly EditOperation[],
  extraChanges?: FileChanges,
): Promise<EditPlan> {
  const compiled = await models.readCompiled(head);
  const applied = await applyWithExtras(models, compiled, operations, extraChanges);
  if (!applied.ok) {
    const details: InvalidEditDetails = {
      index: applied.index,
      reason: applied.failure.reason,
      params: applied.failure.params,
    };
    throw new ApiProblem(
      "invalid_edit",
      `Operation ${applied.index} (${operations[applied.index]?.op}) was refused: ${applied.failure.reason}`,
      details,
    );
  }
  return editPlanOf(head, compiled, applied);
}

/**
 * The `EditPlan` of operations `applyOperations` applied on `head` (its `files` and their compile
 * `base`): the `FileChanges` (sorted), the planned paths and the write gate (renamed keys and
 * moved paths mapped). Shared with the spreadsheet import (`write/imports.ts`), which re-plans
 * without a refused row itself.
 */
export function editPlanOf(
  head: string,
  { files, documents, result: base }: CompiledFiles,
  applied: AppliedOperations,
): EditPlan {
  const changes: FileChanges = {
    upsert: [...applied.files]
      .map(([path, content]) => ({ path, content }))
      .sort((a, b) => compareStrings(a.path, b.path)),
    delete: [...applied.deleted].sort(compareStrings),
  };
  const paths = [...changes.upsert.map((file) => file.path), ...changes.delete].sort(
    compareStrings,
  );
  const gate = writeGate(base, applied.result, {
    renamedKeys: applied.renamedKeys,
    movedPaths: movedPathsOf(changes, files),
  });
  return { head, files, documents, base, applied, changes, paths, gate };
}

/**
 * `applyOperations` with `extraChanges`. The engine throws for an extra change of a path an
 * operation plans (a caller bug there; here the client sent both): on a throw, the operations are
 * planned once more without the extras to find that path and answer `invalid_changes`.
 */
async function applyWithExtras(
  models: ModelService,
  { files, documents, result: base }: CompiledFiles,
  operations: readonly EditOperation[],
  extraChanges: FileChanges | undefined,
) {
  const options = { base, documents };
  if (extraChanges === undefined) return models.applyOperations(files, operations, options);
  try {
    return await models.applyOperations(files, operations, { ...options, extraChanges });
  } catch (error) {
    const alone = await models.applyOperations(files, operations, options);
    if (!alone.ok) return alone;
    const extraPaths = new Set(namedPaths(extraChanges));
    const planned = alone.edits.flatMap((edit) => [
      ...edit.files.map(({ file }) => file),
      ...edit.creates.map(({ file }) => file),
      ...edit.deletes,
    ]);
    const path = planned.find((file) => extraPaths.has(file));
    if (path === undefined) throw error;
    throw new ApiProblem(
      "invalid_changes",
      `${path} is planned by an operation and in extraChanges`,
      {
        reason: "duplicate-path",
        path,
      },
    );
  }
}

/** Every path a change set names (written or deleted), sorted, each once. */
function namedPaths(changes: FileChanges): string[] {
  return [...new Set([...changes.upsert.map((file) => file.path), ...changes.delete])].sort(
    compareStrings,
  );
}

/**
 * What a direct commit is compared by (#1047): the plan's `planHash` and what the files it overwrites held before. The first alone says only what they become: whoever sets a value that a colleague
 * has set in between gets the very same file, and would take their change back unasked. What a deleted file or a replaced text held is in the `planHash` already.
 *
 * Never make the two one, and never change what the engine's covers: interviews and drafts from a report's idea store it and plan again later on their old base. With another hash an interview
 * that was submitted half before an upgrade could never be finished (`replayBound`).
 */
export function commitHashOf({ files, changes, applied }: EditPlan): string {
  const was = changes.upsert.flatMap(({ path }) => {
    const text = files.get(path);
    return text === undefined ? [] : [[path, contentIdOf(text)]];
  });
  if (was.length === 0) return applied.planHash;
  return createHash("sha256")
    .update(JSON.stringify({ plan: applied.planHash, was }))
    .digest("hex");
}

/** The preview of a plan that somebody may commit directly. */
export const commitPreviewOf = (plan: EditPlan): EditPreview => ({
  ...editPreviewOf(plan),
  planHash: commitHashOf(plan),
});

/** The `EditPreview` of a plan: files, semantic diff, findings, names, summaries, `planHash`. */
export function editPreviewOf(plan: EditPlan): EditPreview {
  const { applied } = plan;
  const before = new Set(workspacePaths(plan));
  const files: { path: string; change: EditFileChange }[] = [
    ...plan.changes.upsert.map((file) => ({
      path: file.path,
      change: (before.has(file.path) ? "modified" : "added") as EditFileChange,
    })),
    ...plan.changes.delete.map((path) => ({ path, change: "deleted" as const })),
  ].sort((a, b) => compareStrings(a.path, b.path));
  const changes = diff(plan.base.model, applied.result.model, {
    renamedKeys: applied.renamedKeys,
  });
  const keys = elementChanges(changes);
  const { introduced, resolved } = plan.gate.delta;
  const named = previewNames(
    plan.base.model,
    applied.result.model,
    { ...keys, changed: [...keys.changed, ...extraKeys(applied)] },
    [...introduced, ...resolved],
  );
  return {
    baseCommit: plan.head,
    planHash: applied.planHash,
    files,
    changes,
    renamedKeys: applied.renamedKeys,
    introduced: [...introduced],
    resolved: [...resolved],
    ...named,
    summaries: [...applied.summaries],
    canSubmit: plan.gate.passes && files.length > 0,
  };
}

/** The keys a preview names besides the diff's: renamed keys and the summaries' key params. */
function extraKeys(applied: AppliedOperations): ElementKey[] {
  const keys: ElementKey[] = [];
  for (const [from, to] of Object.entries(applied.renamedKeys)) {
    if (isElementKey(from)) keys.push(from);
    if (isElementKey(to)) keys.push(to);
  }
  for (const summary of applied.summaries) {
    for (const value of Object.values(summary.params)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (typeof item === "string" && isElementKey(item)) keys.push(item);
      }
    }
  }
  return keys;
}

/**
 * `authorizeChange` on the planned paths (ADR-0022: never on a department named in an
 * operation), with the ADR-0026 and ADR-0041 exceptions for the catalog files the plan changes
 * through `setMaintainedBy` and key-user field operations alone (`maintainedBy`, from
 * {@link maintainedByOfPlan} on the plan's base model). Refused: 403
 * `forbidden` with `details { reason, paths }`, `paths` the planned paths refused on their own
 * (all of them when only the whole set is refused), and `scope` for a missing token scope
 * (ADR-0024); the message names the reason (`refusalMessage`). `reviewStatus`: the plan is the
 * server's own one `setProcessReviewStatus` (ADR-0046, `write/review-status.ts`).
 */
export function authorizePlan(
  principal: Principal,
  request: { readonly action: ChangeAction; readonly target: string | undefined },
  plan: Pick<EditPlan, "paths">,
  transport: Transport,
  maintainedBy: readonly MaintainedByChange[],
  reviewStatus = false,
): void {
  const ask = (paths: readonly string[]) =>
    authorizeChange(principal, { ...request, paths, transport, maintainedBy, reviewStatus });
  const verdict = ask(plan.paths);
  if (verdict.allowed) return;
  const refused = plan.paths.filter((path) => !ask([path]).allowed);
  const details: ForbiddenDetails = {
    ...refusalDetails(verdict.reason, request.action),
    paths: refused.length === 0 ? [...plan.paths] : refused,
  };
  throw new ApiProblem("forbidden", refusalMessage(verdict.reason, "edit", request), details);
}

/** Writes go to `main` and scenarios; a proposal ref is written through its proposal. */
function writeTarget(ref: string): string | undefined {
  return refKind(ref) === "proposal" ? undefined : ref;
}

async function requireHead(models: ModelService, ref: string): Promise<string> {
  const head = await models.resolve(ref);
  if (head === null) throw new ApiProblem("ref_not_found", `No branch ${ref}`);
  return head;
}

/**
 * Previews edit operations on the head of `ref` (stateless, writes nothing): plans them
 * ({@link planEdits}) and asks `authorizeChange` whether the caller may propose the planned paths
 * (a `propose` onto the ref; for a proposal ref, without a ref check), with the ADR-0026
 * exception for a catalog file the plan changes through `setMaintainedBy` alone. The route's
 * token scope is `read` (a preview writes nothing), so the token scope is not checked here;
 * `commitEdits` and `proposeOperations` check theirs. `extraChanges` pass
 * `checkFileChanges` first (`invalid_changes`, 413), are planned with the operations (so the
 * `planHash` covers them) and every path they name is authorized as a planned one (ADR-0022).
 *
 * A proposal ref's head is read as `commitEdits` reads it, so a form edit's preview answers
 * the code its commit answers: a closed proposal has no branch (`ref_not_found`), a branch without
 * an open proposal is `proposal_not_open` ({@link openProposalOf}), then the rights of an append
 * as `appendOperations` checks them before its plan ({@link proposalHead}: its creator or a
 * reviewer, `forbidden` `role`; the scope on what the proposal already changes; without the branch
 * `proposal_changed`, 404 `proposal_head_missing` when the stored head commit is gone too). The
 * key-user field exception reads its relation at the proposal's merge base with its target, as
 * the save does ({@link fieldContextAt}).
 *
 * @throws ApiProblem `ref_not_found`, `invalid_edit`, `forbidden` (`details { reason, paths }`),
 *   `invalid_changes`, `payload_too_large`, `proposal_not_open`, `proposal_changed`,
 *   `proposal_head_missing`
 */
export async function previewEdits(
  deps: EditDependencies,
  input: PreviewEditsInput,
): Promise<EditPreview> {
  const { ref, transport } = input;
  const extra = checkedExtras(input.extraChanges, deps.limits);
  // The route's scope is `read`: no token scope here, nor in the proposal's checks
  // (`authorizeAppend` checks the principal's).
  const principal = { ...input.principal, scopes: TOKEN_SCOPES };
  const onProposal =
    refKind(ref) === "proposal"
      ? await proposalHead(deps, {
          principal,
          transport,
          number: await openProposalOf(deps, ref),
          paths: extra?.paths ?? [],
        })
      : undefined;
  const head = onProposal?.head ?? (await requireHead(deps.models, ref));
  const plan = await planEdits(deps.models, head, input.operations, extra?.changes);
  const context =
    onProposal === undefined
      ? { model: plan.base.model }
      : await fieldContextAt(deps.models, onProposal.mergeBase, plan, input.operations);
  authorizePlan(
    principal,
    { action: "propose", target: writeTarget(ref) },
    { paths: authorizedPaths(plan, extra) },
    transport,
    maintainedByOfPlan(input.operations, plan.applied, extra?.paths, context),
  );
  return commitPreviewOf(plan);
}

/**
 * Commits edit operations as previewed (ADR-0022, Experts and admins). `extraChanges` (the
 * template of "Neuer Prozess") pass `checkFileChanges` first (`invalid_changes`, 413). Per
 * attempt:
 *
 * 1. Re-plan on the current head of `ref` with the `extraChanges` ({@link planEdits}):
 *    `ref_not_found`, `invalid_edit`, `invalid_changes` `duplicate-path`.
 * 2. The re-plan's hash ({@link commitHashOf}) must equal the previewed one, else 409 `ref_changed` with
 *    `EditsChangedDetails { preview }` (the new preview to confirm). A head that moved without
 *    touching the planned files gives the same hash and commits on the new head.
 * 3. `authorizeChange` on the planned paths and every `extraChanges` path: a `commit` onto `main`
 *    or a scenario; on a proposal ref, `ProposalService.append` authorizes (a `propose` onto the
 *    proposal's target, with the ADR-0026 exception of the plan's `setMaintainedBy` files) and
 *    stores the operations with the `extraChanges` paths as `extraPaths`.
 * 4. The change-set limits (`invalid_changes`, 413), something to write (`invalid_changes`
 *    `no-changes`), the "no new errors" gate (422 `compile_errors`; inherited errors don't block).
 * 5. One commit by `author` with compare-and-swap on the re-planned head: origin `form`, or
 *    `review` for `promoteLocal` and `mapLocal` ({@link editOrigin}), one
 *    `C4visual-Renamed-Key` trailer per renamed key of the plan, the plan's compile cached, the
 *    audit port. On a proposal ref the commit is appended to the open proposal
 *    (`ProposalService.append`: `proposal_not_open`, its own gate and scope check) with the
 *    plan's compile as `staged`, so the append compiles nothing again.
 *
 * A compare-and-swap failure (the head moved between re-plan and commit) starts the next attempt,
 * which again commits only a re-plan with the previewed hash; after {@link EDIT_COMMIT_ATTEMPTS}
 * it answers `ref_changed` with the last preview, on a proposal ref the last `proposal_changed`.
 * A closed proposal has no branch (`ref_not_found`); `proposal_not_open` is a proposal branch
 * without an open proposal (an unregistered push, or a close that races the commit). An open
 * proposal whose branch is gone answers as its other writes do (as `commitToProposal`):
 * `proposal_changed`, 404 `proposal_head_missing` when the stored head commit is gone too
 * ({@link proposalHead}).
 *
 * @throws ApiProblem `ref_not_found`, `ref_changed`, `invalid_edit`, `forbidden`,
 *   `invalid_changes`, `payload_too_large`, `compile_errors`, `proposal_not_open`,
 *   `proposal_changed`, `proposal_head_missing`
 */
export async function commitEdits(
  deps: EditDependencies,
  input: CommitEditsInput,
  audit: ReviewStatusLog = {},
): Promise<CommitEditsResponse> {
  const { ref, principal, transport } = input;
  const extra = checkedExtras(input.extraChanges, deps.limits);
  const proposal = refKind(ref) === "proposal" ? await openProposalOf(deps, ref) : undefined;
  const origin = editOrigin(input.operations);
  let last: EditPlan | undefined;
  let lostAppend: ApiProblem | undefined;
  for (let attempt = 0; attempt < EDIT_COMMIT_ATTEMPTS; attempt++) {
    const onProposal =
      proposal === undefined
        ? undefined
        : await proposalHead(deps, {
            principal,
            transport,
            number: proposal,
            paths: extra?.paths ?? [],
          });
    const head = onProposal?.head ?? (await requireHead(deps.models, ref));
    const plan = await planEdits(deps.models, head, input.operations, extra?.changes);
    last = plan;
    if (commitHashOf(plan) !== input.planHash) throw editsChanged(ref, plan);
    if (proposal === undefined) {
      // A commit has no `setMaintainedBy` exception: Experts and admins commit to the catalog.
      const paths = authorizedPaths(plan, extra);
      authorizePlan(principal, { action: "commit", target: ref }, { paths }, transport, []);
    }
    const problem = checkFileChanges(plan.changes, deps.limits);
    if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);
    if (plan.paths.length === 0) {
      throw new ApiProblem("invalid_changes", "The operations change nothing", {
        reason: "no-changes",
      });
    }
    requireGate(plan.gate);
    const message = input.message ?? defaultMessage(ref, origin, plan);
    const renamedKeys = plan.applied.renamedKeys;
    const hasRenames = Object.keys(renamedKeys).length > 0;

    if (onProposal !== undefined && proposal !== undefined) {
      try {
        const appended = await deps.proposals.append({
          principal,
          transport,
          author: input.author,
          number: proposal,
          expectedHead: head,
          changes: plan.changes,
          origin,
          message,
          ...(hasRenames ? { renamedKeys } : {}),
          maintainedBy: maintainedByOfPlan(
            input.operations,
            plan.applied,
            extra?.paths,
            await fieldContextAt(deps.models, onProposal.mergeBase, plan, input.operations),
          ),
          staged: stagedOf(plan),
          operations: {
            operations: input.operations,
            summaries: plan.applied.summaries,
            extraPaths: extra?.paths ?? [],
          },
        });
        return { ref, commit: appended.head, parent: head };
      } catch (error) {
        if (error instanceof ApiProblem && error.code === "proposal_changed") {
          lostAppend = error;
          continue;
        }
        throw error;
      }
    }

    const result = await deps.models.commitFiles(
      {
        ref,
        expectedParent: head,
        changes: plan.changes,
        author: input.author,
        message,
        compiled: plan.applied.result,
      },
      {
        origin,
        ...(hasRenames ? { renamedKeys } : {}),
        actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
      },
    );
    if (result.status === "committed") {
      // ADR-0046: a status set in the batch is logged as on the status route.
      await recordReviewStatusChanges(audit.recordAudit, audit.log, {
        actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
        role: principal.role,
        ref,
        commit: result.commit,
        changes: reviewStatusChanges(
          plan.base.model,
          plan.applied.result.model,
          reviewStatusProcesses(input.operations),
        ),
      });
      return { ref, commit: result.commit, parent: head };
    }
  }
  // Every attempt lost its compare-and-swap: the head keeps moving. On a proposal ref the answer is
  // the proposal's own (`proposal_changed`, as the contract lists it).
  throw lostAppend ?? editsChanged(ref, last as EditPlan);
}

/**
 * Creates a change proposal from edit operations (ADR-0022 "An operation proposal": a KeyUser's
 * "Vorschlag senden", an Expert's "Als Vorschlag senden", the interview). Takes a
 * `Principal`, the transport and the author, never a session. In order:
 *
 * 1. `extraChanges` (left out when empty) pass `checkFileChanges` (`invalid_changes`, 413).
 * 2. The target's current head, with `base` on its history (`ref_not_found`, `invalid_changes`
 *    `base-not-on-target`): the operations are re-planned there, without a `planHash` check (an
 *    Expert reviews the result), so a target that moved since the preview is planned anew.
 * 3. The plan with the extras (`invalid_edit`; an extra change of a planned path is
 *    `invalid_changes` `duplicate-path`). A document's text among them that changed on the target since `base` is
 *    `ref_changed`.
 * 4. `authorizeChange` (`propose` onto the target) on every planned path and every `extraChanges`
 *    path (403 `forbidden`, `details { reason, paths }`), with the ADR-0026 exception for a
 *    catalog file the plan changes through `setMaintainedBy` alone. Below the role `expert`
 *    (KeyUsers and grant-only principals), the paths and the departments the `setMaintainedBy`
 *    operations name lie in exactly one department: more is 403 `forbidden` with `reason`
 *    `department` and every path.
 * 5. The plan's change set limits, something to change (`invalid_changes` `no-changes`) and the
 *    "no new errors" gate (422 `compile_errors`).
 * 6. `ProposalService.create` on the planned head with the plan's compile, its renamed keys, the
 *    message (the title, then one line per summary) and the stored operations: the operations,
 *    their summaries and the `extraChanges` paths (`proposal_operations`).
 *
 * @throws ApiProblem `ref_not_found`, `ref_changed`, `invalid_changes`, `payload_too_large`,
 *   `invalid_edit`, `forbidden`, `compile_errors`, and the refusals of `ProposalService.create`
 */
export function proposeOperations(
  deps: EditDependencies,
  input: ProposeOperationsInput,
): Promise<ProposalSummary> {
  const create = () => planOperationsProposal(deps, input);
  return input.request === undefined
    ? create()
    : deps.proposals.withProposalRequest(input.principal.userId, input.request, create);
}

async function planOperationsProposal(
  deps: EditDependencies,
  input: ProposeOperationsInput,
): Promise<ProposalSummary> {
  const { principal, transport, target } = input;
  const extra = checkedExtras(input.extraChanges, deps.limits);
  const head = await deps.proposals.targetHeadFor(target, input.base);
  const plan = await planEdits(deps.models, head, input.operations, extra?.changes);
  if (head !== input.base) await requireSameTexts(deps.models, input.base, plan, extra);
  const extraPaths = extra?.paths ?? [];
  const paths = authorizedPaths(plan, extra);
  const maintainedBy = maintainedByOfPlan(input.operations, plan.applied, extraPaths, {
    model: plan.base.model,
  });
  authorizePlan(principal, { action: "propose", target }, { paths }, transport, maintainedBy);
  requireOneDepartment(
    principal,
    paths,
    maintainedDepartments(input.operations),
    fieldListsOfChanges(maintainedBy),
  );
  requireValidChanges(plan.changes, deps.limits);
  if (plan.paths.length === 0) {
    throw new ApiProblem("invalid_changes", "The operations change nothing", {
      reason: "no-changes",
    });
  }
  requireGate(plan.gate);
  const { renamedKeys, summaries } = plan.applied;
  return deps.proposals.create({
    principal,
    transport,
    author: input.author,
    target,
    baseCommit: head,
    request: input.request,
    title: input.title,
    description: input.note,
    origin: input.origin,
    originRef: input.originRef,
    changes: plan.changes,
    message: [input.title.trim(), "", ...summaryLines(plan)].join("\n"),
    ...(Object.keys(renamedKeys).length > 0 ? { renamedKeys } : {}),
    staged: stagedOf(plan),
    operations: { operations: input.operations, summaries, extraPaths },
    maintainedBy,
  });
}

/**
 * Refuses a proposal whose text would take the place of one that changed on the target since `base`, the version its
 * author wrote on (#568): the reviewer would see the other person's words go, and nobody would have decided that.
 *
 * @throws ApiProblem `ref_changed`
 */
async function requireSameTexts(
  models: ModelService,
  base: string,
  plan: EditPlan,
  extra: CheckedExtras | undefined,
): Promise<void> {
  const texts = (extra?.changes.upsert ?? []).filter(({ path }) => isDocumentPath(path));
  if (texts.length === 0) return;
  const idsOf = (documents: DocumentList) => new Map(documents.map(({ path, id }) => [path, id]));
  const before = idsOf((await models.readCompiled(base)).documents);
  const now = idsOf(plan.documents);
  const changed = texts.find(({ path }) => before.get(path) !== now.get(path));
  if (changed === undefined) return;
  throw new ApiProblem("ref_changed", `${changed.path} changed since ${base}`);
}

export interface AppendOperationsInput extends EditActing {
  /** The commit author: the user. */
  readonly author: Signature;
  /** The open proposal's number. */
  readonly number: number;
  /** The proposal head the client planned on (the preview's `baseCommit`). */
  readonly expectedHead: string;
  readonly operations: readonly EditOperation[];
  /** Generated files that come with the operations (the template of "Neuer Prozess"). */
  readonly extraChanges?: FileChanges | undefined;
  readonly message?: string | undefined;
  /** What the request was (`AppendToProposalInput.request`); set by the server, never by a client. */
  readonly request?: string | undefined;
}

/**
 * Adds edit operations to an open proposal as one commit (ADR-0022, ADR-0023): a guided
 * form's "Zum Vorschlag hinzufügen" on the proposal's ref, by its author (a KeyUser too) or a
 * reviewer. Takes a `Principal`, the transport and the author, never a session. In order:
 *
 * 1. `extraChanges` (left out when empty; the template of "Neuer Prozess") pass
 *    `checkFileChanges` (`invalid_changes`, 413).
 * 2. The open proposal (`proposal_not_found`, `proposal_not_open`), the rights of an append
 *    before anything is planned (`ProposalService.authorizeAppend` with the `extraChanges` paths
 *    only: the creator or a reviewer, `forbidden` `role`, and `authorizeChange` on what the
 *    proposal already changes) and its head, which must be `expectedHead` (`proposal_changed`:
 *    the client previews again). Without the branch the answer is the change-set source's:
 *    404 `proposal_head_missing` when the stored head commit is gone too.
 * 3. The plan on that head with the `extraChanges` (`invalid_edit`, `invalid_changes`
 *    `duplicate-path`): the plan the preview showed, the pipeline being deterministic
 *    (invariant 2), so no `planHash` is needed.
 * 4. Below the role `expert`, one department as for an operation proposal: the plan's paths and
 *    the `extraChanges` paths, the departments its `setMaintainedBy` operations name and the
 *    proposal's own (403 `forbidden` `department`).
 * 5. The plan's change set limits, something to change (`invalid_changes` `no-changes`) and the
 *    "no new errors" gate (422 `compile_errors`).
 * 6. `ProposalService.append` on that head with the plan's compile: the creator or a reviewer
 *    (`forbidden` `role`), `authorizeChange` on the plan's and the `extraChanges` paths with the
 *    ADR-0026 exception of the plan's `setMaintainedBy` files, compare-and-swap, the operations
 *    stored with the commit (the `extraChanges` paths as `extraPaths`, ADR-0022), origin
 *    `form` (`review` for the review queue's operations, {@link editOrigin}); the author's commit
 *    resets a 'Rückfrage'.
 *
 * @throws ApiProblem `proposal_not_found`, `proposal_not_open`, `proposal_changed`,
 *   `proposal_head_missing`, `invalid_edit`, `forbidden`, `invalid_changes`,
 *   `payload_too_large`, `compile_errors`
 */
export async function appendOperations(
  deps: EditDependencies,
  input: AppendOperationsInput,
): Promise<ProposalSummary> {
  const { principal, transport, number } = input;
  const extra = checkedExtras(input.extraChanges, deps.limits);
  const proposal = await deps.proposals.get(number);
  if (proposal === null) throw new ApiProblem("proposal_not_found", `No proposal #${number}`);
  if (proposal.status !== "open") {
    throw new ApiProblem("proposal_not_open", `#${number} is ${proposal.status}`);
  }
  // The rights first, so a caller who may not add to the proposal never costs a plan: the
  // creator or a reviewer, in scope with what the proposal already changes. Without the branch
  // the change-set source's answer: 404 `proposal_head_missing` when the stored head
  // commit is gone too, else `proposal_changed`. `append` checks all of it again under the lock.
  const { head, mergeBase } = await deps.proposals.authorizeAppend({
    principal,
    transport,
    number,
    paths: extra?.paths ?? [],
  });
  if (head !== input.expectedHead) {
    throw new ApiProblem("proposal_changed", `#${number} moved; preview again`, {
      expected: input.expectedHead,
      actual: head,
    });
  }
  const plan = await planEdits(deps.models, head, input.operations, extra?.changes);
  const maintainedBy = maintainedByOfPlan(
    input.operations,
    plan.applied,
    extra?.paths,
    await fieldContextAt(deps.models, mergeBase, plan, input.operations),
  );
  requireOneDepartment(
    principal,
    authorizedPaths(plan, extra),
    [
      ...maintainedDepartments(input.operations),
      ...proposal.departments.map((key) => key.slice("org:".length)),
    ],
    fieldListsOfChanges(maintainedBy),
  );
  requireValidChanges(plan.changes, deps.limits);
  if (plan.paths.length === 0) {
    throw new ApiProblem("invalid_changes", "The operations change nothing", {
      reason: "no-changes",
    });
  }
  requireGate(plan.gate);
  const origin = editOrigin(input.operations);
  const { renamedKeys, summaries } = plan.applied;
  return deps.proposals.append({
    principal,
    transport,
    author: input.author,
    number,
    expectedHead: head,
    changes: plan.changes,
    origin,
    message: input.message ?? defaultMessage(proposal.ref, origin, plan),
    ...(Object.keys(renamedKeys).length > 0 ? { renamedKeys } : {}),
    maintainedBy,
    staged: stagedOf(plan),
    operations: { operations: input.operations, summaries, extraPaths: extra?.paths ?? [] },
    request: input.request,
  });
}

/** `extraChanges` that passed `checkFileChanges`, with every path they name (sorted). */
interface CheckedExtras {
  readonly changes: FileChanges;
  readonly paths: readonly string[];
}

/**
 * The request's `extraChanges`: left out when empty, else checked with `checkFileChanges`
 * and the configured limits (`invalid_changes`, 413) before anything is planned, with every path
 * they name: what `authorizeChange` is asked about besides the planned paths (ADR-0022) and what
 * `proposal_operations` stores as `extraPaths`.
 */
function checkedExtras(
  changes: FileChanges | undefined,
  limits: FileChangesLimits,
): CheckedExtras | undefined {
  if (changes === undefined || (changes.upsert.length === 0 && changes.delete.length === 0)) {
    return undefined;
  }
  requireValidChanges(changes, limits);
  // As git stores them (no leading BOM, LF): what the plan compares with the head's files, pairs
  // as moves, compiles and commits.
  const stored: FileChanges = {
    upsert: changes.upsert.map(({ path, content }) => ({ path, content: toStoredText(content) })),
    delete: changes.delete,
  };
  return { changes: stored, paths: namedPaths(stored) };
}

/**
 * The paths `authorizeChange` is asked about (ADR-0022): every path the plan writes or deletes and
 * every path the `extraChanges` name, also one the plan leaves as it is (an upsert equal to the
 * head's file, a delete of a missing one), sorted.
 */
function authorizedPaths(
  plan: Pick<EditPlan, "paths">,
  extra: CheckedExtras | undefined,
): string[] {
  if (extra === undefined) return [...plan.paths];
  return [...new Set([...plan.paths, ...extra.paths])].sort(compareStrings);
}

/** `checkFileChanges` with the configured limits, as an `ApiProblem`. */
function requireValidChanges(changes: FileChanges, limits: FileChangesLimits): void {
  const problem = checkFileChanges(changes, limits);
  if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);
}

/**
 * One department per proposal below the role `expert` (KeyUsers, grant-only principals): a form
 * submit or an interview belongs to one department, and so does its review. The departments are
 * those of the paths, those the batch's `setMaintainedBy` operations name (ADR-0026) and, on an
 * append, the proposal's stored departments, which include those its stored `setMaintainedBy`
 * operations name (`proposalScope`): a catalog-only `maintainedBy vertrieb` proposal of a
 * Vertrieb and Einkauf KeyUser refuses an appended Einkauf operation (`department`). The batch's
 * key-user field operations (ADR-0041, `fields`: per operation the departments whose data its
 * target is) name no department themselves: one department must be in every list, and it must be
 * the one of the paths and `setMaintainedBy` operations when they have one. Operation
 * proposals only (ADR-0017): upload, editor, MCP and push proposals keep the
 * per-path department scope of `authorizeChange`, so upload, editor and MCP proposals may span a
 * KeyUser's departments; pushes are Expert-only (ADR-0024).
 */
function requireOneDepartment(
  principal: Principal,
  paths: readonly string[],
  maintained: readonly string[],
  fields: readonly (readonly string[])[] = [],
): void {
  if (principal.role !== null && hasRole(principal.role, "expert")) return;
  const named = [...new Set([...scopeOf(paths).departments, ...maintained])];
  // One department in every field list: the named one, else one of the principal's that the
  // lists share.
  const own = new Set([...principal.departments, ...principal.grants.map((g) => g.department)]);
  const one = chosenFieldDepartment(fields, named, own) !== undefined;
  if (named.length <= 1 && (fields.length === 0 || one)) return;
  const details: ForbiddenDetails = { reason: "department", paths: [...paths] };
  throw new ApiProblem("forbidden", "A KeyUser's proposal changes one department", details);
}

/**
 * The plan as the compile `ProposalService.create` and `append` would otherwise make with
 * `ModelService.compileOverlay`: laid over the plan's head, its files as the overlay lists
 * them, its gate (renamed keys and moved paths mapped, as the overlay's) and its result. Passed
 * as `staged`, so a proposal from operations compiles once, in the plan.
 */
export function stagedOf(plan: EditPlan): StagedCompile {
  return {
    baseCommit: plan.head,
    changes: overlayFilesOf(plan),
    gate: plan.gate,
    result: plan.applied.result,
  };
}

/**
 * The plan's files as `ModelService.compileOverlay` lists them: `added`, `modified`, `unchanged`
 * (an upsert equal to the head's text, which the service drops) and `deleted`, sorted by path.
 */
function overlayFilesOf(plan: EditPlan): OverlayFile[] {
  const known = comparableFiles(plan);
  return [
    ...plan.changes.upsert.map((file) => {
      const before = known.get(file.path);
      const content = isDocumentPath(file.path)
        ? documentMark(documentFileOf(file.path, file.content))
        : file.content;
      const change: OverlayFile["change"] =
        before === undefined ? "added" : before === content ? "unchanged" : "modified";
      return { path: file.path, change };
    }),
    ...plan.changes.delete.map((path) => ({ path, change: "deleted" as const })),
  ].sort((a, b) => compareStrings(a.path, b.path));
}

/**
 * The head of the open proposal `number` and its merge base with the target, after the rights of
 * an append as `appendOperations` checks them before its plan (`ProposalService.authorizeAppend`
 * with the `extraChanges` paths `paths`): `forbidden` `role` for anyone but its creator or a
 * reviewer (an interview proposal: a reviewer), `authorizeChange` on what the proposal already
 * changes, `proposal_not_open` when it closed meanwhile; without the branch 404
 * `proposal_head_missing` when the stored head commit is gone too (a partial restore), else 409
 * `proposal_changed`; never `ref_not_found` for the branch. `commitEdits` and `previewEdits` read
 * a proposal ref's head here.
 */
async function proposalHead(
  deps: EditDependencies,
  input: EditActing & { readonly number: number; readonly paths: readonly string[] },
): Promise<{ readonly head: string; readonly mergeBase: string | null }> {
  const { head, mergeBase } = await deps.proposals.authorizeAppend(input);
  return { head, mergeBase };
}

/**
 * What a batch added to a proposal reads the key-user field exception on (ADR-0041): whose data
 * a group or record is, on the compile of the proposal's merge base with its target, where the
 * replay of its later saves reads it (`ProposalService.ownMaintainedBy`), never on its head,
 * which holds the proposal's own unmerged changes: a step that `writes` a record or a
 * `setMaintainedBy` of an earlier save opens no field before an Expert merged it. A field that
 * an earlier save added is found on the head the batch is planned on (`declaredOn`, the plan's
 * base), so its group is read there and the group's maintainers at the merge base. Without a
 * merge base no field operation counts; without a field operation nothing is compiled.
 */
async function fieldContextAt(
  models: ModelService,
  mergeBase: string | null,
  plan: Pick<EditPlan, "base">,
  operations: readonly EditOperation[],
): Promise<FieldContext> {
  if (mergeBase === null) return {};
  if (!operations.some((operation) => fieldOperation(operation) !== undefined)) return {};
  return { model: (await models.compiledCommit(mergeBase)).model, declaredOn: plan.base.model };
}

/** The number of the open proposal on a proposal branch. */
async function openProposalOf(deps: EditDependencies, ref: string): Promise<number> {
  const label = (await deps.proposals.refLabels()).get(ref);
  if (label !== undefined) return label.number;
  await requireHead(deps.models, ref);
  // A branch without an open proposal: an unregistered push.
  throw new ApiProblem("proposal_not_open", `${ref} is not an open proposal`);
}

function editsChanged(ref: string, plan: EditPlan): ApiProblem {
  const details: EditsChangedDetails = { preview: commitPreviewOf(plan) };
  return new ApiProblem(
    "ref_changed",
    `${ref} moved and the operations now plan differently; confirm the new preview`,
    details,
  );
}

const EDIT_LABEL: Readonly<Partial<Record<Origin, string>>> = {
  form: "Form edit",
  review: "Review edit",
};

/**
 * `Form edit to main: addRole` (`Review edit` for the review queue; `n operations` for a batch),
 * then one line per operation summary: `addRole department=org:vertrieb name=Disponent`.
 */
function defaultMessage(ref: string, origin: Origin, plan: EditPlan): string {
  const { summaries } = plan.applied;
  const what = summaries.length === 1 ? (summaries[0]?.op ?? "") : `${summaries.length} operations`;
  return [`${EDIT_LABEL[origin] ?? "Edit"} to ${ref}: ${what}`, "", ...summaryLines(plan)].join(
    "\n",
  );
}

/** One line per operation summary: `addRole department=org:vertrieb name=Disponent`. */
export function summaryLines(plan: EditPlan): string[] {
  return plan.applied.summaries.map((summary) => {
    const params = Object.entries(summary.params)
      .sort(([a], [b]) => compareStrings(a, b))
      .map(
        ([name, value]) =>
          `${name}=${clip(Array.isArray(value) ? value.join(",") : String(value))}`,
      );
    return [summary.op, ...params].join(" ");
  });
}

/** Longest parameter value a message line shows (descriptions run to 4000 characters). */
const MESSAGE_VALUE_LENGTH = 80;

/** One line, at most {@link MESSAGE_VALUE_LENGTH} characters. */
function clip(value: string): string {
  const line = value.replaceAll(/\s+/g, " ").trim();
  return line.length <= MESSAGE_VALUE_LENGTH ? line : `${line.slice(0, MESSAGE_VALUE_LENGTH - 1)}…`;
}
