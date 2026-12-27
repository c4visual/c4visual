import { type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { mergeOf } from "./review.ts";

// The "Konflikt" chip of the proposal list (`ProposalListItem.conflict`): whether merging an
// open proposal into its target head would conflict, as the review decides it (`mergeOf`:
// `git merge-tree`, `.bpmn` files whole, ADR-0025; unrelated histories are no conflict). The
// outcome is a pure function of both commits, so it is cached by them: a list that polls runs no
// git process for a proposal and a target that did not move.

/** Outcomes kept; the least recently used goes first. */
export const CONFLICT_CHECK_CACHE_MAX = 1000;

/** Merge checks of one list page in flight at once (git processes are expensive on Windows). */
export const CONFLICT_CHECKS_IN_FLIGHT = 4;

/**
 * How long a list waits for merge checks. After a merge every open proposal has a new target head, and 50 checks take longer
 * than a list may (#569): the rest runs on, those rows say `pending`, and a later list has their answer.
 */
export const CONFLICT_CHECK_WAIT_MS = 400;

/** So often a pair is tried before no list says `pending` for it any more: a commit that is gone never gets an outcome. */
export const CONFLICT_CHECK_TRIES = 3;

/** One check: the target head and the proposal head. */
export interface ConflictQuestion {
  readonly targetHead: string;
  readonly head: string;
}

/**
 * What a list is told about one question: the outcome; `pending`, there is none yet, so ask again; `undefined`, git could not
 * tell {@link CONFLICT_CHECK_TRIES} times, so do not wait for it.
 */
export type ConflictAnswer = boolean | "pending" | undefined;

export interface ConflictCheckOptions {
  /** Default {@link CONFLICT_CHECK_CACHE_MAX}. */
  readonly max?: number;
  /** Default {@link CONFLICT_CHECK_WAIT_MS}; `Infinity` waits for every check (tests). */
  readonly waitMs?: number;
  /** Told of a check that failed for another reason than git's answer: a list goes without its mark, never without its rows. */
  readonly onError?: (error: unknown) => void;
}

export class ConflictCheck {
  /**
   * The outcomes by {@link keyOf}; a number: so many tries in a row had none. Every list tries again, but from
   * {@link CONFLICT_CHECK_TRIES} on none says `pending`, or a client would ask for ever.
   */
  private readonly outcomes = new Map<string, boolean | number>();
  /** The checks under way, so two lists share one. */
  private readonly pending = new Map<string, Promise<boolean | undefined>>();
  /** The lists' checks that run on. */
  private readonly running = new Set<Promise<void>>();
  private readonly max: number;
  private readonly waitMs: number;
  private readonly onError: (error: unknown) => void;
  private stopped = false;

  constructor(options: ConflictCheckOptions = {}) {
    this.max = options.max ?? CONFLICT_CHECK_CACHE_MAX;
    this.waitMs = options.waitMs ?? CONFLICT_CHECK_WAIT_MS;
    this.onError = options.onError ?? (() => {});
  }

  /** Starts no further check and waits for those under way. */
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.all([...this.running]);
  }

  /**
   * Whether merging `head` into `targetHead` conflicts, or `undefined` when git cannot tell (a
   * commit gone after a partial restore): the next list asks again.
   */
  async conflicts(
    workspace: GitWorkspace,
    question: ConflictQuestion,
  ): Promise<boolean | undefined> {
    const key = keyOf(question);
    const cached = this.outcomes.get(key);
    if (typeof cached === "boolean") {
      this.remember(key, cached);
      return cached;
    }
    let checking = this.pending.get(key);
    if (checking === undefined) {
      checking = this.check(workspace, question, key).finally(() => this.pending.delete(key));
      this.pending.set(key, checking);
    }
    return checking;
  }

  private async check(
    workspace: GitWorkspace,
    question: ConflictQuestion,
    key: string,
  ): Promise<boolean | undefined> {
    try {
      const merge = await mergeOf(workspace, question.targetHead, question.head);
      const outcome = merge !== null && merge.status !== "clean";
      this.remember(key, outcome);
      return outcome;
    } catch (error) {
      const failures = this.outcomes.get(key);
      this.remember(key, (typeof failures === "number" ? failures : 0) + 1);
      if (!(error instanceof WorkspaceError)) this.onError(error);
      return undefined;
    }
  }

  /** Keeps `outcome` as the most recently used one. */
  private remember(key: string, outcome: boolean | number): void {
    this.outcomes.delete(key);
    this.outcomes.set(key, outcome);
    if (this.outcomes.size > this.max) {
      const oldest = this.outcomes.keys().next().value;
      if (oldest !== undefined) this.outcomes.delete(oldest);
    }
  }

  /**
   * {@link conflicts} for each question, at most `CONFLICT_CHECKS_IN_FLIGHT` at once, in order. One not answered within the
   * wait is `pending` and runs on for a later list.
   */
  async conflictsOf(
    workspace: GitWorkspace,
    questions: readonly ConflictQuestion[],
  ): Promise<ConflictAnswer[]> {
    const outcomes = new Array<boolean | undefined>(questions.length).fill(undefined);
    let next = 0;
    const worker = async () => {
      while (next < questions.length && !this.stopped) {
        const index = next++;
        outcomes[index] = await this.conflicts(workspace, questions[index] as ConflictQuestion);
      }
    };
    const all = Promise.all(
      Array.from({ length: Math.min(CONFLICT_CHECKS_IN_FLIGHT, questions.length) }, worker),
    ).then(() => {});
    this.running.add(all);
    void all.then(() => this.running.delete(all));
    await this.within(all);
    return outcomes.map(
      (outcome, index) => outcome ?? this.withoutOutcome(questions[index] as ConflictQuestion),
    );
  }

  private withoutOutcome(question: ConflictQuestion): "pending" | undefined {
    const failures = this.outcomes.get(keyOf(question));
    const givenUp = typeof failures === "number" && failures >= CONFLICT_CHECK_TRIES;
    return givenUp || this.stopped ? undefined : "pending";
  }

  /** Waits for `all`, at most as long as a list may. */
  private async within(all: Promise<void>): Promise<void> {
    if (this.waitMs === Number.POSITIVE_INFINITY) return all;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.waitMs);
    });
    await Promise.race([all, late]);
    clearTimeout(timer);
  }
}

const keyOf = ({ targetHead, head }: ConflictQuestion): string => `${targetHead}:${head}`;
