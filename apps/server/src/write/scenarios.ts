import {
  type ArchivedScenario,
  type ArchivedScenarioInfo,
  type ConflictResolution,
  type FileChangesLimits,
  parseScenarioArchiveRef,
  type RefInfo,
  type RefreshedScenario,
  type RefSlug,
  SCENARIO_ARCHIVE_PREFIX,
  type ScenarioBusyDetails,
  type ScenarioConflicts,
  type ScenarioProposalsOpenDetails,
  type ScenarioRefreshPreview,
  type ScenarioRefreshSource,
  type ScenarioSource,
  scenarioArchiveRef,
  TOKEN_SCOPES,
} from "@c4visual/api-contract";
import { isDocumentPath } from "@c4visual/model";
import type { GitWorkspace, Signature } from "@c4visual/workspace";
import { authorizeChange, type Principal, type Transport } from "../auth/permissions.ts";
import {
  refusalDetails,
  type ScenarioVerb,
  scenarioRefusalMessage,
} from "../auth/refusal-messages.ts";
import { ApiProblem } from "../errors.ts";
import { workspacePaths } from "../model/documents.ts";
import type { ErrorLog, ModelService } from "../model/model-service.ts";
import { type KeyWait, KeyWaitTimeout } from "../proposals/keyed-lock.ts";
import {
  type PlannedRefreshMerge,
  planRefreshMerge,
  refreshConflicts,
  refreshPreviewOf,
} from "../proposals/refresh.ts";
import { type AppCommits, changesBetween } from "../proposals/review.ts";
import { type RecordAudit, recordAuditSafely } from "./audit.ts";
import { requireGate } from "./gate.ts";
import { RENAMED_KEY_TRAILER } from "./trailers.ts";

// Scenario management (ADR-0004 and its update 2026-11-11, ADR-0008): Experts and admins
// start a Soll scenario from `main`, another scenario or a snapshot, archive one, and
// (ADR-0023 update 2026-11-12) refresh one from `main` (or, another scenario) with a merge
// commit, without git.

export interface ScenarioDependencies {
  /** Resolves `main`, scenarios and snapshots (tags peeled) to their commits. */
  readonly models: Pick<ModelService, "resolve">;
  /** The company repository: the merge base, the create-only branch write and the archive. */
  readonly workspace: () => Promise<GitWorkspace>;
  /** The audit port: one `ref-update` event per created or archived scenario. */
  readonly recordAudit: RecordAudit;
}

export interface CreateScenarioInput {
  /** The caller, built for `transport` (`principalOf` on the route). */
  readonly principal: Principal;
  /**
   * The endpoint's transport, never from a request: the route's (`rest`). Neither MCP nor the
   * interview create refs, so `authorizeChange` refuses theirs.
   */
  readonly transport: Transport;
  /** The slug of the new scenario: it becomes `scenario/<name>`. */
  readonly name: RefSlug;
  /** `main`, `scenario/<slug>` or `snapshot/<slug>`. */
  readonly from: ScenarioSource;
}

/**
 * Creates the scenario `scenario/<name>` at the commit `from` points to (`createScenario`):
 *
 * 1. `authorizeChange` (`commit` onto `scenario/<name>`, no paths, over `input.transport`): 403
 *    `forbidden` with `details.reason`. Experts and admins over REST with the `commit` scope;
 *    MCP and the interview never create refs (ADR-0013), so their transports are refused
 *    (`transport`), as are KeyUsers, viewers and grant-only principals (`role`).
 * 2. `from` must exist: 404 `ref_not_found`.
 * 3. Its commit must share a merge base with `main` (the rule of a pushed scenario,
 *    `git/push-policy.ts`, ADR-0024): 422 `unrelated_histories`, also when `main` has no commit.
 * 4. The branch is created with compare-and-swap from nothing: 409 `conflict` when
 *    `scenario/<name>` exists already, also when a concurrent create won.
 * 5. One `ref-update` audit event with the origin `ref` (ADR-0004 update 2026-11-11): `old:
 *    null`, the new commit, no paths. A failed record is logged and the scenario stands. No gate:
 *    a new ref writes no content.
 *
 * Returns the new ref as `GET /api/v1/refs` lists it.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `unrelated_histories`, `conflict`
 */
export async function createScenario(
  deps: ScenarioDependencies,
  input: CreateScenarioInput,
  log: ErrorLog,
): Promise<RefInfo> {
  const { principal, transport, from } = input;
  const ref = `scenario/${input.name}`;
  authorizeScenario(principal, transport, ref, "create");

  const [base, main] = await Promise.all([deps.models.resolve(from), deps.models.resolve("main")]);
  if (base === null) throw new ApiProblem("ref_not_found", `No ref ${from}`);
  const workspace = await deps.workspace();
  // `main` itself (or a ref at its head) needs no git call: it is its own merge base.
  const mergeBase =
    main === null ? null : main === base ? main : await workspace.mergeBase(main, base);
  if (mergeBase === null) {
    throw new ApiProblem(
      "unrelated_histories",
      `${from} shares no history with main; a scenario must branch from main's history`,
    );
  }

  const created = await workspace.createBranch(`refs/heads/${ref}`, base);
  if (created.status === "conflict") {
    throw new ApiProblem("conflict", `${ref} exists already`, { ref });
  }
  await recordAuditSafely(
    deps.recordAudit,
    {
      type: "ref-update",
      actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
      origin: "ref",
      ref,
      old: null,
      new: created.commit,
      paths: [],
    },
    log,
    { ref, commit: created.commit },
  );

  const info = await workspace.readCommit(created.commit);
  if (info === null) throw new Error(`commit ${created.commit} of ${ref} is missing`);
  return {
    name: ref,
    kind: "scenario",
    commit: created.commit,
    committedAt: info.committer.date,
    author: info.author.name,
  };
}

/** What an archive needs beyond a creation: the open proposals that target a scenario. */
export interface ArchiveScenarioDependencies extends ScenarioDependencies {
  /** The numbers of the open proposals that target `ref`, ascending (`openProposalsTargeting`). */
  readonly openProposalsTargeting: (ref: string) => Promise<readonly number[]>;
  /**
   * Runs `task` while no proposal can be registered for `ref` (`ProposalService.holdTarget`): the
   * check for open proposals and the archive run inside it. Gives up with `KeyWaitTimeout` when the
   * key stays held past `wait.waitMs`; `task` never runs then.
   */
  readonly holdTarget: <T>(ref: string, task: () => Promise<T>, wait?: KeyWait) => Promise<T>;
  /** How long an archive waits for the scenario's key; {@link ARCHIVE_WAIT_MS} unless set (tests). */
  readonly archiveWaitMs?: number;
}

/**
 * How long an archive waits for the scenario's key before it answers 409 `ref_busy`. A git
 * push that registers proposals for the scenario holds the key from `pre-receive` until the push
 * is recorded, normally a few seconds; one whose hooks stall would hold it up to
 * `C4V_GIT_HOOK_TIMEOUT_MS` (5 minutes by default), and the archive does not wait that long.
 */
export const ARCHIVE_WAIT_MS = 10_000;

/** The retry hint of a `ref_busy` archive (`ScenarioBusyDetails.retryAfterSeconds`). */
export const ARCHIVE_RETRY_AFTER_SECONDS = 5;

export interface ArchiveScenarioInput {
  /** Trusted server author; new archive dates are durable Git tagger metadata. */
  readonly tagger: Signature;
  /** The caller, built for `transport` (`principalOf` on the route). */
  readonly principal: Principal;
  /** The endpoint's transport, never from a request: the route's (`rest`). */
  readonly transport: Transport;
  /** The scenario's slug: `scenario/<slug>` is archived. */
  readonly slug: RefSlug;
}

/**
 * Archives the scenario `scenario/<slug>` (`archiveScenario`; ADR-0004 update 2026-11-11):
 *
 * 1. `authorizeChange` (`commit` onto `scenario/<slug>`, no paths, over `input.transport`): 403
 *    `forbidden` with `details.reason`, as {@link createScenario}: Experts and admins over REST
 *    only; KeyUsers, viewers and grant-only principals (`role`), MCP and the interview
 *    (`transport`) never archive.
 * 2. The scenario must exist: 404 `ref_not_found`.
 * 3. No open proposal may target it: 409 `proposal_open` with `ScenarioProposalsOpenDetails`
 *    (`{ ref, proposals }`). They are merged, declined or withdrawn first. This check and steps 4
 *    and 5 run under `deps.holdTarget`, the key under which every proposal create writes
 *    its row after checking its target exists and a push registering proposals for the scenario
 *    holds until it is done: a proposal created alongside either is listed here or finds the
 *    scenario archived (404 `ref_not_found`, the push's `unknown-target`). The archive waits for
 *    the key {@link ARCHIVE_WAIT_MS} at most: a push that holds it longer is 409
 *    `ref_busy` (`ScenarioBusyDetails`, a retry hint in `retryAfterSeconds`), nothing changes.
 * 4. The archive name: `refs/archive/scenario/<slug>` for the slug's first archive; a slug
 *    archived before (re-created through this route or a push, then archived again) takes the
 *    next generation, `refs/archive/scenario/<slug>.<n>` with n one above the highest the slug
 *    has ({@link nextArchiveRef}, ADR-0004 clarification 2026-11-12). So archiving a
 *    re-used slug never fails for good on its earlier archive. Chosen under the key, so two
 *    archives of one slug never pick the same name.
 * 5. `GitWorkspace.archiveBranch`: that archive ref created at the head just read (create-only)
 *    and the branch deleted against that head, both with compare-and-swap in one `update-ref`
 *    transaction, so either both happen or neither. A head that moved or vanished meanwhile is
 *    409 `ref_changed` (`{ expected, actual }`). An archive name taken between the listing and
 *    the write (outside the ordinary target lock) is reused only when its raw object is this
 *    head commit: the legacy direct-commit case, then only the branch is deleted. A different
 *    raw object, including an annotated object at the same peeled head, is 409 `conflict`
 *    (`{ ref }`); nothing changes and a retry takes the next generation.
 * 6. One `ref-update` audit event with the origin `ref`: the old head, `new: null`, no paths. A
 *    failed record is logged and the archive stands. No gate: no content is written.
 *
 * Returns the scenario, its archive ref and the archived head.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `proposal_open`, `ref_changed`, `conflict`,
 *   `ref_busy`
 */
export async function archiveScenario(
  deps: ArchiveScenarioDependencies,
  input: ArchiveScenarioInput,
  log: ErrorLog,
): Promise<ArchivedScenario> {
  const { principal, transport } = input;
  const ref = `scenario/${input.slug}`;
  authorizeScenario(principal, transport, ref, "archive");

  const head = await deps.models.resolve(ref);
  if (head === null) throw new ApiProblem("ref_not_found", `No scenario ${ref}`);
  const archiveRef = await holdScenario(deps, ref, async () => {
    const open = await deps.openProposalsTargeting(ref);
    if (open.length > 0) {
      const details: ScenarioProposalsOpenDetails = { ref, proposals: [...open] };
      throw new ApiProblem(
        "proposal_open",
        `${ref} is the target of open proposals: ${open.map((n) => `#${n}`).join(", ")}`,
        details,
      );
    }

    // The archive ref is chosen under the key as well: archives of one slug run one after the
    // other, so two of them never pick the same ref.
    const workspace = await deps.workspace();
    const archiveRef = await nextArchiveRef(workspace, input.slug);
    const archived = await workspace.archiveBranch(`refs/heads/${ref}`, archiveRef, head, {
      tagger: input.tagger,
      message: `Archived scenario ${ref}\n`,
    });
    if (archived.status === "conflict") {
      if (archived.ref === archiveRef && archived.actual !== head) {
        throw new ApiProblem("conflict", `${archiveRef} was taken meanwhile`, { ref: archiveRef });
      }
      // The branch moved/vanished, or the occupied archive's raw object is this head commit:
      // only the legacy direct-commit collision reuses it and deletes the branch against head.
      const deleted =
        archived.ref === archiveRef
          ? await workspace.deleteBranch(`refs/heads/${ref}`, head)
          : archived;
      if (deleted.status === "conflict") {
        throw new ApiProblem("ref_changed", `${ref} moved while it was archived`, {
          expected: head,
          actual: deleted.actual,
        });
      }
    }
    return archiveRef;
  });
  await recordAuditSafely(
    deps.recordAudit,
    {
      type: "ref-update",
      actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
      origin: "ref",
      ref,
      old: head,
      new: null,
      paths: [],
    },
    log,
    { ref, commit: head },
  );
  return { name: ref, archiveRef, commit: head };
}

/** Read only this private namespace; no commit-date or retained-audit fallback for legacy dates. */
export async function listArchivedScenarios(
  deps: Pick<ScenarioDependencies, "workspace">,
): Promise<ArchivedScenarioInfo[]> {
  const workspace = await deps.workspace();
  const result: ArchivedScenarioInfo[] = [];
  for (const record of await workspace.listRefHeads([SCENARIO_ARCHIVE_PREFIX])) {
    const parsed = parseScenarioArchiveRef(record.ref);
    if (parsed === null) continue;
    result.push({
      name: `scenario/${parsed.slug}`,
      archiveRef: record.ref,
      commit: record.commit,
      generation: parsed.generation,
      archivedAt: record.tagger?.date ?? null,
    });
  }
  return result.sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.generation - b.generation,
  );
}

export interface RestoreScenarioInput {
  readonly principal: Principal;
  readonly transport: Transport;
  readonly slug: RefSlug;
  readonly archiveRef: string;
  readonly expectedCommit: string;
}
/** Restoring creates a ref only; retains all archive generations and uses the existing audit policy. */
export async function restoreScenario(
  deps: ArchiveScenarioDependencies,
  input: RestoreScenarioInput,
  log: ErrorLog,
): Promise<RefInfo> {
  const ref = `scenario/${input.slug}`;
  authorizeScenario(input.principal, input.transport, ref, "create");
  if (parseScenarioArchiveRef(input.archiveRef)?.slug !== input.slug)
    throw new ApiProblem("bad_request", "The archive does not belong to this scenario");
  return holdScenario(deps, ref, async () => {
    const workspace = await deps.workspace();
    const archived = await workspace.resolve(input.archiveRef);
    if (archived === null)
      throw new ApiProblem("ref_not_found", "The archived scenario does not exist", {
        ref: input.archiveRef,
      });
    if (archived !== input.expectedCommit)
      throw new ApiProblem("ref_changed", "The archived scenario changed", {
        expected: input.expectedCommit,
        actual: archived,
      });
    const main = await deps.models.resolve("main");
    if (main === null || (await workspace.mergeBase(main, archived)) === null)
      throw new ApiProblem("unrelated_histories", "The archive shares no history with main");
    const created = await workspace.restoreBranch(ref, input.archiveRef, archived);
    if (created.status === "conflict") {
      if (created.ref === `refs/heads/${ref}`)
        throw new ApiProblem("conflict", `${ref} exists already`, { ref });
      throw new ApiProblem("ref_changed", "The archived scenario changed", {
        expected: created.expected,
        actual: created.actual,
      });
    }
    await recordAuditSafely(
      deps.recordAudit,
      {
        type: "ref-update",
        actor: {
          userId: input.principal.userId,
          tokenId: input.principal.tokenId,
          transport: input.transport,
        },
        origin: "ref",
        ref,
        old: null,
        new: created.commit,
        paths: [],
      },
      log,
      { ref, commit: created.commit },
    );
    const info = await workspace.readCommit(created.commit);
    if (info === null) throw new Error(`commit ${created.commit} of ${ref} is missing`);
    return {
      name: ref,
      kind: "scenario",
      commit: created.commit,
      committedAt: info.committer.date,
      author: info.author.name,
    };
  });
}

/**
 * `task` under the scenario's key (`deps.holdTarget`), waiting for it {@link ARCHIVE_WAIT_MS} at
 * most: a key still held then (a push registering proposals for the scenario whose hooks
 * stall) is 409 `ref_busy` with a retry hint, and `task` never runs.
 */
async function holdScenario<T>(
  deps: ArchiveScenarioDependencies,
  ref: string,
  task: () => Promise<T>,
): Promise<T> {
  try {
    return await deps.holdTarget(ref, task, { waitMs: deps.archiveWaitMs ?? ARCHIVE_WAIT_MS });
  } catch (error) {
    if (!(error instanceof KeyWaitTimeout)) throw error;
    const details: ScenarioBusyDetails = { ref, retryAfterSeconds: ARCHIVE_RETRY_AFTER_SECONDS };
    throw new ApiProblem(
      "ref_busy",
      `Another write, such as a git push, still holds ${ref}; retry shortly`,
      details,
    );
  }
}

/**
 * The archive name for the next archive of `slug`: `refs/archive/scenario/<slug>` when the slug was
 * never archived, else `refs/archive/scenario/<slug>.<n>` with n one above the highest generation
 * it has (gaps stay gaps). One `for-each-ref` over `refs/archive/scenario/`.
 */
async function nextArchiveRef(workspace: GitWorkspace, slug: RefSlug): Promise<string> {
  let highest = 0;
  for (const { ref } of await workspace.listArchiveRefs(SCENARIO_ARCHIVE_PREFIX)) {
    const parsed = parseScenarioArchiveRef(ref);
    if (parsed?.slug === slug) highest = Math.max(highest, parsed.generation);
  }
  return scenarioArchiveRef(slug, highest + 1);
}

// "Aus main aktualisieren" (ADR-0023 update 2026-11-12, ADR-0004 update 2026-11-12,
// ADR-0021 update 2026-11-12 "scenario refresh"): `main` merged into `scenario/<slug>` with a merge
// commit, on the ref-level refresh core of the proposal refresh (`proposals/refresh.ts`).
// The scenario is the refreshed branch (`ours`, the first parent; "proposal" in the conflict texts
// and `take`), the source the head brought in (`theirs`, "target"): `main` by default, or another
// scenario (ADR-0023 update 2026-11-14), with the same gate against both heads.

/**
 * The default source of a scenario refresh ("Aus main aktualisieren", ADR-0023 update
 * 2026-11-12).
 */
const MAIN = "main";

/** What a scenario refresh reads, compiles and writes with. */
export interface RefreshScenarioDependencies {
  /**
   * Resolves the scenario and its source, compiles both heads and the merge result (the refresh
   * core), and writes the merge commit with compare-and-swap on both heads (`commitMerge`,
   * audited).
   */
  readonly models: Pick<
    ModelService,
    "resolve" | "readCompiled" | "compileTree" | "compileResolved" | "commitMerge"
  >;
  /** The company repository: the merge base, merge-tree, the blobs and the trailers. */
  readonly workspace: () => Promise<GitWorkspace>;
  /** The change-set limits: the resolutions' edited texts hold at most `maxBytes`. */
  readonly limits: FileChangesLimits;
  /**
   * The commits among `commits` the app wrote (`appCommitsAmong`, proposals/store.ts: the
   * content writes `app_commits` records): only their `C4visual-Renamed-Key` trailers
   * count in the gate, as the scenario compare reads them; a pushed commit's are the client's
   * (ADR-0021, ADR-0024).
   */
  readonly appCommits: (commits: readonly string[]) => Promise<AppCommits>;
}

/** Who refreshes which scenario, for its conflicts. */
export interface ScenarioRefreshSubject {
  /** The caller, built for `transport` (`principalOf` on the route). */
  readonly principal: Principal;
  /**
   * The endpoint's transport, never from a request: the route's (`rest`). MCP and the interview
   * never refresh a scenario (ADR-0013), so `authorizeChange` refuses theirs.
   */
  readonly transport: Transport;
  /** The scenario's slug: `scenario/<slug>` is refreshed. */
  readonly slug: RefSlug;
  /**
   * The source merged in: `main` when absent, or another scenario. The scenario itself
   * holds itself already (`invalid_changes` `up-to-date`).
   */
  readonly from?: ScenarioRefreshSource | undefined;
}

/** A refresh as the dialog sends it, or its preview. */
export interface PreviewScenarioRefreshInput extends ScenarioRefreshSubject {
  /** The scenario head the caller saw (compare-and-swap). */
  readonly expectedHead: string;
  /** The source's head the caller saw (compare-and-swap): `main`'s by default. */
  readonly expectedMainHead: string;
  /** One resolution per conflicted path (`take: "proposal"` keeps the scenario's side). */
  readonly resolutions?: readonly ConflictResolution[] | undefined;
}

export interface RefreshScenarioInput extends PreviewScenarioRefreshInput {
  /** The merge commit's author: the caller (`authorOf`). */
  readonly author: Signature;
}

/**
 * Refreshes the scenario `scenario/<slug>` from its source `input.from` (`refreshScenario`): `main`
 * by default, or another scenario (ADR-0023 update 2026-11-14), with the same checks, the
 * same gate and the same write, the source's head in place of `main`'s. In this order:
 *
 * 1. `authorizeChange` (`commit` onto `scenario/<slug>`, no paths, over `input.transport`): 403
 *    `forbidden` with `details.reason`. Experts and admins over REST with the `commit` scope
 *    (ADR-0021 "Who writes where"); KeyUsers, viewers and grant-only principals (`role`), a token
 *    without `commit` (`token-scope`; the route's scope refuses it first) and MCP and the
 *    interview (`transport`) never refresh a scenario.
 * 2. Both heads, compare-and-swap (ADR-0023): the scenario (404 `ref_not_found`) at
 *    `expectedHead`, then the source (404 `ref_not_found`) at `expectedMainHead`; a head that
 *    moved is 409 `ref_changed` `{ expected, actual }`. Nothing retries.
 * 3. The refresh core (`planRefreshMerge`): a common history (409 `merge_conflict`
 *    `unrelated-histories`) with something to bring in (422 `invalid_changes` `up-to-date`: the
 *    source's head is an ancestor of the scenario head, as it is when the source is the
 *    scenario); the merge (`.bpmn` files whole): conflicts without resolutions are 409
 *    `merge_conflict` (`MergeConflictDetails`), resolutions cover exactly the conflicts, never
 *    keep markers, never edit a `.bpmn`, a binary file or a symlink (422 `invalid_resolution`;
 *    413 `payload_too_large` past `limits.maxBytes`); an edited text may also name a
 *    non-conflicted text file of the merge result (`not-in-merge` otherwise), its path
 *    authorized as the refresh is; the compile of the result.
 * 4. The gate (ADR-0021 update 2026-11-12 "scenario refresh", `refreshGate`): an error blocks (422
 *    `compile_errors`) only when it is new against the scenario head and against the source's
 *    head, the scenario's renamed keys of `mergeBase..head` mapped on the source's side from the
 *    app's own commits ({@link scenarioAppCommits}). No override.
 * 5. `ModelService.commitMerge` onto `scenario/<slug>`: parents [scenario head, the source's
 *    head], the tree from `git merge-tree --write-tree` (resolutions applied), the author
 *    `input.author`, the message `Merge <source> into scenario/<slug>` with the trailer
 *    `C4visual-Origin: merge` (no `C4visual-Proposal`), compare-and-swap on the scenario at its
 *    head and on the source at its head in one ref transaction (either moved meanwhile: 409
 *    `ref_changed`, nothing lands); the result's compile cached and one `ref-update` audit event
 *    with the origin `merge` (the workspace paths the merge changes on the scenario).
 *
 * Open proposals that target the scenario become stale, as after any commit on it; the source does
 * not move, so proposals that target it stay as they are.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`, `ref_changed`, `merge_conflict`,
 * `invalid_resolution`, `payload_too_large`, `invalid_changes`, `compile_errors`
 */
export async function refreshScenario(
  deps: RefreshScenarioDependencies,
  input: RefreshScenarioInput,
): Promise<RefreshedScenario> {
  const { principal, transport } = input;
  const source = input.from ?? MAIN;
  const { ref, planned } = await planScenarioRefresh(deps, input);
  requireGate(planned.gate);

  const { files } = changesBetween(planned.headSide, planned.result);
  const written = await deps.models.commitMerge(
    {
      ref,
      merge: planned.merge,
      mergeParentRef: source,
      resolutions: planned.resolutions,
      edits: planned.edits,
      author: input.author,
      message: `Merge ${source} into ${ref}`,
      compiled: planned.result.result,
      mergedPaths: workspacePaths(planned.result),
      paths: files.map((file) => file.path),
    },
    {
      origin: "merge",
      actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
    },
  );
  if (written.status === "conflict") {
    throw written.ref === `refs/heads/${ref}`
      ? refChanged(ref, planned.head, written.actual)
      : refChanged(source, planned.targetHead, written.actual);
  }
  return { name: ref, commit: written.commit, mainHead: planned.targetHead };
}

/**
 * The gate's verdict on a scenario refresh before it is sent (`previewScenarioRefresh`): the checks
 * of {@link refreshScenario} on the same input, in the same order, and its gate on the same merge
 * result, answered as `ScenarioRefreshPreview` instead of refused as `compile_errors`. The role
 * rights are the refresh's; the token scope is not checked, since the preview writes nothing (the
 * route's scope is `read`, as the proposal refresh preview's). Writes nothing.
 *
 * @throws ApiProblem the refresh's refusals but `compile_errors`
 */
export async function previewScenarioRefresh(
  deps: RefreshScenarioDependencies,
  input: PreviewScenarioRefreshInput,
): Promise<ScenarioRefreshPreview> {
  const principal = { ...input.principal, scopes: TOKEN_SCOPES };
  const { ref, planned } = await planScenarioRefresh(deps, { ...input, principal });
  return { name: ref, ...refreshPreviewOf(planned) };
}

/**
 * What refreshing `scenario/<slug>` from the source's current head conflicts on
 * (`scenarioConflicts`; `input.from`, `main` by default or another scenario), for the
 * dialog: the refresh's rights (Experts and admins over REST; the token scope is not checked, this
 * reads only), then both heads (404 `ref_not_found` for a missing scenario or source), and the
 * core's `refreshConflicts`: the merge base, per conflicted path (`.bpmn` files whole) the merge
 * base's, the scenario's (`proposal`) and the source's (`target`) text and git's merge with
 * markers, and per side the workspace files it changed since the merge base. No conflicts when the
 * merge is clean, the source brings nothing in or the two share no history. Reads only.
 *
 * @throws ApiProblem `forbidden`, `ref_not_found`
 */
export async function scenarioConflicts(
  deps: Pick<RefreshScenarioDependencies, "models" | "workspace">,
  input: ScenarioRefreshSubject,
): Promise<ScenarioConflicts> {
  const ref = `scenario/${input.slug}`;
  authorizeRefresh({ ...input.principal, scopes: TOKEN_SCOPES }, input.transport, ref);
  const source = input.from ?? MAIN;
  const [head, sourceHead] = await Promise.all([
    deps.models.resolve(ref),
    deps.models.resolve(source),
  ]);
  if (head === null) throw new ApiProblem("ref_not_found", `No scenario ${ref}`);
  if (sourceHead === null) throw sourceNotFound(source);
  const workspace = await deps.workspace();
  const found = await refreshConflicts(workspace, { head, targetHead: sourceHead });
  // The scenario keeps its own text of a document unless the Expert decides otherwise: it was
  // written for the state the scenario plans (ADR-0049). Nothing is preselected for a diagram.
  const conflicts = found.conflicts.map((conflict) =>
    isDocumentPath(conflict.path) ? { ...conflict, preselected: "proposal" as const } : conflict,
  );
  return { name: ref, ...found, conflicts };
}

/** `authorizeChange` of a scenario refresh: a `commit` onto `ref`, no paths. */
function authorizeRefresh(principal: Principal, transport: Transport, ref: string): void {
  authorizeScenario(principal, transport, ref, "refresh");
}

/**
 * `authorizeChange` of a scenario write (a `commit` onto `ref`; `paths` only for the edits of a
 * refresh's merge result), or 403 `forbidden`
 * with `details.reason` (and the missing `scope` for `token-scope`), its message naming the
 * reason (`scenarioRefusalMessage`).
 */
export function authorizeScenario(
  principal: Principal,
  transport: Transport,
  ref: string,
  verb: ScenarioVerb,
  paths: readonly string[] = [],
): void {
  const verdict = authorizeChange(principal, {
    action: "commit",
    target: ref,
    paths: [...paths],
    transport,
  });
  if (!verdict.allowed) {
    throw new ApiProblem(
      "forbidden",
      scenarioRefusalMessage(verdict.reason, verb, ref),
      refusalDetails(verdict.reason, "commit"),
    );
  }
}

/** 404 `ref_not_found` for a refresh's missing source: `main`, or a scenario archived meanwhile. */
function sourceNotFound(source: string): ApiProblem {
  return new ApiProblem(
    "ref_not_found",
    source === MAIN ? `No branch ${MAIN}` : `No scenario ${source}`,
  );
}

function refChanged(ref: string, expected: string, actual: string | null): ApiProblem {
  return new ApiProblem("ref_changed", `${ref} moved; reload and refresh again`, {
    expected,
    actual,
  });
}

/**
 * A scenario refresh up to its write, shared by {@link refreshScenario} and
 * {@link previewScenarioRefresh}: the rights, both heads (compare-and-swap) and the refresh core
 * with its gate. See {@link refreshScenario} for the order of the checks.
 */
async function planScenarioRefresh(
  deps: RefreshScenarioDependencies,
  input: PreviewScenarioRefreshInput,
): Promise<{ readonly ref: string; readonly planned: PlannedRefreshMerge }> {
  const ref = `scenario/${input.slug}`;
  authorizeRefresh(input.principal, input.transport, ref);
  const source = input.from ?? MAIN;
  const [head, sourceHead] = await Promise.all([
    deps.models.resolve(ref),
    deps.models.resolve(source),
  ]);
  if (head === null) throw new ApiProblem("ref_not_found", `No scenario ${ref}`);
  if (head !== input.expectedHead) throw refChanged(ref, input.expectedHead, head);
  if (sourceHead === null) throw sourceNotFound(source);
  if (sourceHead !== input.expectedMainHead) {
    throw refChanged(source, input.expectedMainHead, sourceHead);
  }
  const workspace = await deps.workspace();
  let mergeBase: string | null = null;
  const planned = await planRefreshMerge(
    { workspace, models: deps.models, limits: deps.limits },
    {
      head,
      targetHead: sourceHead,
      names: { branch: ref, target: source },
      resolutions: input.resolutions,
      beforeMerge: async (base) => {
        mergeBase = base;
      },
      // The edits of non-conflicted files: the refresh right on their paths too.
      authorizeEdits: (paths) =>
        authorizeScenario(input.principal, input.transport, ref, "refresh", paths),
      appCommits: () => scenarioAppCommits(deps, workspace, mergeBase, head),
    },
  );
  return { ref, planned };
}

/**
 * The commits of `mergeBase..head` the app wrote on the scenario, among those that carry a
 * `C4visual-Renamed-Key` trailer (`trailersBetween`, then `deps.appCommits`: the `app_commits`
 * record), each `true` when planned from edit operations: what the gate maps the
 * scenario's renames with on the source's side, as the scenario compare does. None without
 * a merge base or a commit of the scenario's own. One `git log` and, with trailers, two queries.
 */
async function scenarioAppCommits(
  deps: Pick<RefreshScenarioDependencies, "appCommits">,
  workspace: GitWorkspace,
  mergeBase: string | null,
  head: string,
): Promise<AppCommits> {
  if (mergeBase === null || mergeBase === head) return new Map();
  const trailers = await workspace.trailersBetween(mergeBase, head, RENAMED_KEY_TRAILER);
  if (trailers.length === 0) return new Map();
  return deps.appCommits([...new Set(trailers.map((entry) => entry.commit))]);
}
