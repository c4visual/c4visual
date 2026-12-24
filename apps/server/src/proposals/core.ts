import { type FileChanges, type ForbiddenDetails, refKind } from "@c4visual/api-contract";
import { diff, summarizeDiff } from "@c4visual/model";
import { type BranchInfo, type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { and, eq, ne } from "drizzle-orm";
import {
  ACTION_SCOPE,
  authorizeChange,
  type ChangeRequest,
  type Principal,
} from "../auth/permissions.ts";
import { refusalMessage } from "../auth/refusal-messages.ts";
import type { Database } from "../db/client.ts";
import { interviewSubmissionAttempts } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { LruCache } from "../model/lru.ts";
import type { ModelService } from "../model/model-service.ts";
import { noAudit, type RecordAudit, type RefUpdateEvent } from "../write/audit.ts";
import { fieldOperation, fieldOperationLists } from "../write/maintained-by.ts";
import { MOVED_PATH_TRAILER, PROPOSAL_TRAILER, RENAMED_KEY_TRAILER } from "../write/trailers.ts";
import { KeyedLock } from "./keyed-lock.ts";
import { type ProposalScope, proposalScope, scopeOf } from "./paths.ts";
import { type AppCommits, appCommitsOf, proposalRenamedKeys } from "./review.ts";
import { REVIEW_CACHE_MAX } from "./review-cache.ts";
import {
  appCommitsAmong,
  loadCommitEvents,
  loadOperationCommits,
  loadProposal,
  loadProposalOperations,
  nextProposalNumber,
  type ProposalRecord,
  type ProposalRow,
  type StoredOperations,
  storeProposalChangeSummary,
} from "./store.ts";

/** Where the service logs: ids only, never titles, texts or comment bodies. */
export interface ProposalLog {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

/** What every part of the proposal service works with. */
export interface ProposalPorts {
  readonly db: Database;
  readonly now?: () => Date;
  readonly models: ModelService;
  /** The company repository (the app's lazy one). */
  readonly workspace: () => Promise<GitWorkspace>;
  /** The audit port, for the ref updates the service writes itself (branch creations, closes). */
  readonly recordAudit?: RecordAudit;
  /**
   * Whether the audit log holds a `ref-update` of `ref` (short name) to `commit`: a
   * repair records the event of a merge or a create that a crash cut off only when this says no.
   * Default: always "recorded", so a service without a readable audit log repairs no audit event.
   */
  readonly refUpdateRecorded?: (ref: string, commit: string) => Promise<boolean>;
  readonly log?: ProposalLog;
}

/** Numbers tried before a create gives up (each skip is logged). */
const MAX_NUMBER_ATTEMPTS = 1000;

/** The files of a compile read from the cache alone: {@link proposalRenamedKeys} reads none. */
export const NO_FILES: ReadonlyMap<string, string> = new Map();

export const HEADS = "refs/heads/";

/** Where the heads of closed proposals are kept: {@link archiveRefOf}. */
export const ARCHIVE_PREFIX = "refs/archive/proposal/";

/** Where the head of a closed proposal is kept (create-only). */
export function archiveRefOf(number: number): string {
  return `${ARCHIVE_PREFIX}${number}`;
}

export function proposalChanged(
  number: number,
  expected: string,
  actual: string | null,
): ApiProblem {
  return new ApiProblem("proposal_changed", `#${number} moved; reload it`, { expected, actual });
}

/** Every path a change set names, sorted. */
export function namedPaths(changes: FileChanges): string[] {
  return [...changes.upsert.map((file) => file.path), ...changes.delete].sort();
}

export function parseOrBadRequest<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  value: unknown,
  what: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiProblem("bad_request", `Invalid ${what}`);
  return parsed.data;
}

/** The heads of the possible targets (`main`, `scenario/*`) among `branches`. */
function targetHeads(branches: readonly BranchInfo[]): string[] {
  return branches.flatMap((branch) => {
    const kind = refKind(branch.name);
    return kind === "main" || kind === "scenario" ? [branch.commit] : [];
  });
}

/**
 * The record if its proposal is open.
 *
 * @throws ApiProblem `proposal_not_open`
 */
export function requireStatusOpen(record: ProposalRecord): ProposalRecord {
  if (record.row.status !== "open") {
    throw new ApiProblem("proposal_not_open", `#${record.row.number} is ${record.row.status}`);
  }
  return record;
}

/**
 * `authorizeChange`, or 403 `forbidden` with the refusal reason (and the missing `scope` for
 * `token-scope`, as the access hook names it, ADR-0024), its message naming the reason
 * (`refusalMessage`).
 */
export function authorize(principal: Principal, request: ChangeRequest): void {
  const verdict = authorizeChange(principal, request);
  if (!verdict.allowed) {
    const details: ForbiddenDetails = {
      reason: verdict.reason,
      ...(verdict.reason === "token-scope" ? { scope: ACTION_SCOPE[request.action] } : {}),
    };
    throw new ApiProblem("forbidden", refusalMessage(verdict.reason, "proposal", request), details);
  }
}

declare const held: unique symbol;

/**
 * Proof that nobody else changes proposal `number` meanwhile: what a method takes that is only
 * right under the proposal's key. Only {@link ProposalCore} makes one, from three sources: a task
 * that holds the key ({@link ProposalCore.hold}), a push, which holds it across several calls
 * ({@link ProposalCore.heldByPush}), and the startup reconcile, which runs before anyone else
 * ({@link ProposalCore.heldAtStartup}).
 *
 * The type cannot say when the key is released: never keep the proof beyond its task. Nor does it
 * stop a call that takes the key itself, which would wait for its own caller for ever (the key is
 * not re-entrant): under the key call none of `finishMergeOnRead`, `finishMergesOnList` and
 * `finishFailedRequest` of the recovery.
 */
export interface HeldProposal {
  readonly number: number;
  readonly [held]: true;
}

/**
 * What the proposal service and its parts share (proposal-service.ts): the ports with their
 * defaults, the proposals' keys and the reads and derived records that more than one of them needs.
 * It moves no ref and closes nothing.
 */
export class ProposalCore {
  readonly db: Database;
  readonly now: () => Date;
  readonly models: ModelService;
  readonly workspace: () => Promise<GitWorkspace>;
  readonly recordAudit: RecordAudit;
  readonly refUpdateRecorded: (ref: string, commit: string) => Promise<boolean>;
  readonly log: ProposalLog;
  readonly lock = new KeyedLock();
  /**
   * The scenario's commits with a renamed-key or moved-path trailer of a proposal made from a
   * scenario ({@link scenarioAppCommits}), by `<base>.<source head>`: what git holds of fixed
   * commits, never which of them the app wrote.
   */
  private readonly scenarioCommits = new LruCache<string, readonly string[]>(REVIEW_CACHE_MAX);

  constructor(options: ProposalPorts) {
    this.db = options.db;
    this.now = options.now ?? (() => new Date());
    this.models = options.models;
    this.workspace = options.workspace;
    this.recordAudit = options.recordAudit ?? noAudit;
    this.refUpdateRecorded = options.refUpdateRecorded ?? (async () => true);
    this.log = options.log ?? {
      info: () => {},
      warn: (object, message) => console.warn(message, object),
      error: (object, message) => console.error(message, object),
    };
  }

  /** Runs `task` once every earlier write of proposal `number` has settled, holding its key. */
  hold<T>(number: number, task: (held: HeldProposal) => Promise<T>): Promise<T> {
    return this.lock.run(String(number), () => task(this.proof(number)));
  }

  /**
   * The proof of a push, between `ProposalService.lockPush`, which takes the key of every pushed
   * proposal, and its release: git's hooks call the service in between.
   */
  heldByPush(number: number): HeldProposal {
    return this.proof(number);
  }

  /** The proof of the startup reconcile: it runs before the server listens and takes no key. */
  heldAtStartup(number: number): HeldProposal {
    return this.proof(number);
  }

  private proof(number: number): HeldProposal {
    return { number } as HeldProposal;
  }

  async requireRecord(number: number, includePending = false): Promise<ProposalRecord> {
    const record = await loadProposal(this.db, number);
    if (!includePending) await this.requireNotPendingInterview(number);
    if (record === null) throw new ApiProblem("proposal_not_found", `No proposal #${number}`);
    return record;
  }

  async requireNotPendingInterview(number: number): Promise<void> {
    const [pending] = await this.db
      .select({ id: interviewSubmissionAttempts.id })
      .from(interviewSubmissionAttempts)
      .where(
        and(
          eq(interviewSubmissionAttempts.proposalNumber, number),
          ne(interviewSubmissionAttempts.state, "completed"),
        ),
      );
    if (pending) throw new ApiProblem("proposal_not_found", `No proposal #${number}`);
  }

  /**
   * The next free numbers for a new proposal, given the repository's `branches`: one git already
   * knows is skipped (logged). A create takes the first and asks for the next when another writer
   * was faster; both count as an attempt, and after {@link MAX_NUMBER_ATTEMPTS} there are none.
   */
  async *freeNumbers(
    workspace: GitWorkspace,
    branches: readonly BranchInfo[],
  ): AsyncGenerator<number, void, void> {
    const heads = targetHeads(branches);
    for (let attempt = 0; attempt < MAX_NUMBER_ATTEMPTS; attempt++) {
      const number = await nextProposalNumber(this.db);
      if (await this.numberTaken(workspace, number, branches, heads)) {
        this.log.warn({ number }, "proposal number skipped: git already knows it");
        continue;
      }
      yield number;
    }
  }

  /** Whether git already uses `number`: its branch, its archive ref or a merge trailer. */
  private async numberTaken(
    workspace: GitWorkspace,
    number: number,
    branches: readonly BranchInfo[],
    heads: readonly string[],
  ): Promise<boolean> {
    const [reservedAttempt] = await this.db
      .select({ id: interviewSubmissionAttempts.id })
      .from(interviewSubmissionAttempts)
      .where(eq(interviewSubmissionAttempts.proposalNumber, number));
    if (reservedAttempt) return true;
    const ref = `proposal/${number}`;
    if (branches.some((branch) => branch.name === ref)) return true;
    if ((await workspace.resolve(archiveRefOf(number))) !== null) return true;
    return (await workspace.findTrailer(heads, PROPOSAL_TRAILER, String(number))) !== null;
  }

  /**
   * The scope proposal `number` is stored with for its changed `paths` ({@link proposalScope}):
   * with the departments its stored `setMaintainedBy` operations name while a catalog file changes,
   * and those its stored key-user field operations count for on the compile of `head`, the
   * proposal's new head (ADR-0041). Reads `proposal_operations` only then, and the compile only for
   * field operations.
   */
  async storedScope(
    row: Pick<ProposalRow, "number" | "departments">,
    paths: readonly string[],
    head: string,
    /** Batches stored in the same transaction as the scope, after the stored ones. */
    pending: readonly StoredOperations[] = [],
  ): Promise<ProposalScope> {
    const scope = scopeOf(paths);
    if (!scope.touchesCatalog) return scope;
    const operations = [...(await loadProposalOperations(this.db, row.number)), ...pending].flatMap(
      (record) => record.operations,
    );
    const lists = operations.some((operation) => fieldOperation(operation) !== undefined)
      ? fieldOperationLists(operations, (await this.models.compiledCommit(head)).model)
      : [];
    // The department the exception counted for the proposal: the one it is already listed under.
    return proposalScope(paths, operations, lists, row.departments);
  }

  /**
   * Stores what a proposal with a commit of files changes, for its row in the lists
   * (`proposal_change_summaries`): the lines of the model diff (`summarizeDiff`) from its base to
   * its head, as `row` holds both right after the write. Called by every write that moves a
   * proposal head to content from files (a change set of files on create and append, a push, a
   * scenario's proposal and its follow), and by an append of operations or a refresh once the
   * proposal has such a summary, so the stored summary is always of the proposal's whole change,
   * never of one commit: saving one element twice is one line, and what a refresh brought in from
   * the target is none.
   *
   * Both compiles come from the cache by commit (`ModelService.compiledCommit`: no git process
   * on a hit): the head's is the write's own (a pushed or a scenario's head is compiled here,
   * once, and the review reads it from the cache), the base was a target head, compiled by the
   * create's gate. A rename shows in a diff as a removal and an addition, so only then the
   * proposal's renamed keys are read (`proposalRenamedKeys`, one `git log`, as the review reads
   * them) and the renamed element becomes one changed line.
   *
   * Derived data: a failure is logged and the write stands (a pushed head's compile can be
   * refused by a busy compile pool). The stored summary is then of the previous head, and the
   * lists show none until a later write stores one (`loadListRowFacts` reads a stored summary
   * only while its commit is the row's head).
   */
  async storeChangeSummary(row: ProposalRow): Promise<void> {
    const { number, baseCommit: base, headCommit: head } = row;
    try {
      const [before, after] = await Promise.all([
        this.models.compiledCommit(base),
        this.models.compiledCommit(head),
      ]);
      const from = before.model;
      const to = after.model;
      let changes = diff(from, to);
      if (changes.added.length > 0 && changes.removed.length > 0) {
        const renamedKeys = await proposalRenamedKeys(
          await this.workspace(),
          { from: base, to: head },
          { files: NO_FILES, result: before },
          { files: NO_FILES, result: after },
          await this.appCommits(row),
        );
        if (Object.keys(renamedKeys).length > 0) changes = diff(from, to, { renamedKeys });
      }
      await storeProposalChangeSummary(
        this.db,
        number,
        head,
        summarizeDiff(changes, from, to),
        this.now(),
      );
    } catch (error) {
      this.log.warn({ err: error, number, commit: head }, "proposal change summary not stored");
    }
  }

  /**
   * The commits the app wrote on proposal `row` (`appCommitsOf`): their renamed keys count. For a
   * proposal made from a scenario also the scenario's commits the app wrote
   * ({@link scenarioAppCommits}), so a rename inside the scenario counts once.
   */
  async appCommits(row: ProposalRow): Promise<AppCommits> {
    const [events, planned, scenario] = await Promise.all([
      loadCommitEvents(this.db, row.number),
      loadOperationCommits(this.db, row.number),
      this.scenarioAppCommits(row),
    ]);
    const own = appCommitsOf(row.origin, events, planned);
    return scenario.size === 0 ? own : new Map([...scenario, ...own]);
  }

  /**
   * The commits of a proposal made from a scenario (origin `scenario`) that the app wrote on the
   * scenario before the proposal was made (ADR-0023 update 2026-11-12, "Review"): among the
   * commits of `base..sourceHead` that carry a `C4visual-Renamed-Key` or `C4visual-Moved-Path`
   * trailer (two `git log`), those `app_commits` names (`appCommitsAmong`, the
   * compare route's rule). A commit pushed to the scenario is the client's, whatever its message
   * says (ADR-0024). None for any other proposal, or when the source head is gone from the
   * repository (a partial restore): then the scenario's renames count as removals and additions.
   *
   * Only the commits with trailers are kept (by base and source head: git's answer for fixed
   * commits), so a repeated review runs no `git log`; `app_commits` is asked on every call. Git
   * moves a scenario's ref before its write records the commit there, so a review in between
   * sees a commit of the app as none, and the next review, after the record, as the app's.
   */
  async scenarioAppCommits(row: ProposalRow): Promise<AppCommits> {
    const { sourceHead, baseCommit } = row;
    if (row.origin !== "scenario" || sourceHead === null || sourceHead === baseCommit) {
      return new Map();
    }
    const key = `${baseCommit}.${sourceHead}`;
    let commits = this.scenarioCommits.get(key);
    if (commits === undefined) {
      const workspace = await this.workspace();
      try {
        const [renames, moves] = await Promise.all([
          workspace.trailersBetween(baseCommit, sourceHead, RENAMED_KEY_TRAILER),
          workspace.trailersBetween(baseCommit, sourceHead, MOVED_PATH_TRAILER),
        ]);
        commits = [...new Set([...renames, ...moves].map((entry) => entry.commit))];
      } catch (error) {
        if (error instanceof WorkspaceError && error.code === "not-found") return new Map();
        throw error;
      }
      this.scenarioCommits.set(key, commits);
    }
    return appCommitsAmong(this.db, commits);
  }

  /**
   * Whether `commit` (a client's expected head) is a commit before `head` on its history: `false`
   * also for a commit the repository does not have.
   */
  async isEarlierHead(workspace: GitWorkspace, commit: string, head: string): Promise<boolean> {
    try {
      return commit !== head && (await workspace.isAncestor(commit, head));
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === "not-found") return false;
      throw error;
    }
  }

  async audit(event: RefUpdateEvent): Promise<void> {
    try {
      await this.recordAudit(event);
    } catch (error) {
      this.log.error({ err: error, ref: event.ref }, "audit record failed");
    }
  }
}
