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
 * than a list may (#569): the rest runs on, the rows go without their chip, and the next list has it.
 */
export const CONFLICT_CHECK_WAIT_MS = 400;

/** One check: the target head and the proposal head. */
export interface ConflictQuestion {
  readonly targetHead: string;
  readonly head: string;
}

export class ConflictCheck {
  private readonly outcomes = new Map<string, boolean>();
  /** The checks under way, so two lists share one. */
  private readonly pending = new Map<string, Promise<boolean | undefined>>();
  /** The lists' checks that run on. */
  private readonly running = new Set<Promise<unknown>>();
  private readonly max: number;
  private readonly waitMs: number;
  private stopped = false;

  constructor(max = CONFLICT_CHECK_CACHE_MAX, waitMs = CONFLICT_CHECK_WAIT_MS) {
    this.max = max;
    this.waitMs = waitMs;
  }

  /** Starts no further check and waits for those under way. */
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled([...this.running]);
  }

  /**
   * Whether merging `head` into `targetHead` conflicts, or `undefined` when git cannot tell (a
   * commit gone after a partial restore): not cached, the next list asks again.
   */
  async conflicts(
    workspace: GitWorkspace,
    question: ConflictQuestion,
  ): Promise<boolean | undefined> {
    const key = `${question.targetHead}:${question.head}`;
    const cached = this.outcomes.get(key);
    if (cached !== undefined) {
      this.outcomes.delete(key);
      this.outcomes.set(key, cached);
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
    let outcome: boolean;
    try {
      const merge = await mergeOf(workspace, question.targetHead, question.head);
      outcome = merge !== null && merge.status !== "clean";
    } catch (error) {
      if (error instanceof WorkspaceError) return undefined;
      throw error;
    }
    this.outcomes.set(key, outcome);
    if (this.outcomes.size > this.max) {
      const oldest = this.outcomes.keys().next().value;
      if (oldest !== undefined) this.outcomes.delete(oldest);
    }
    return outcome;
  }

  /**
   * {@link conflicts} for each question, at most `CONFLICT_CHECKS_IN_FLIGHT` at once, in order. `undefined` also for one not
   * answered within {@link CONFLICT_CHECK_WAIT_MS}.
   */
  async conflictsOf(
    workspace: GitWorkspace,
    questions: readonly ConflictQuestion[],
  ): Promise<(boolean | undefined)[]> {
    const outcomes = new Array<boolean | undefined>(questions.length);
    let next = 0;
    const worker = async () => {
      while (next < questions.length && !this.stopped) {
        const index = next++;
        outcomes[index] = await this.conflicts(workspace, questions[index] as ConflictQuestion);
      }
    };
    const all = Promise.all(
      Array.from({ length: Math.min(CONFLICT_CHECKS_IN_FLIGHT, questions.length) }, worker),
    );
    // A failure after the answer has no one to tell: the next list asks again.
    const settled = all.then(
      () => undefined,
      () => undefined,
    );
    this.running.add(settled);
    void settled.then(() => this.running.delete(settled));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.waitMs);
    });
    try {
      await Promise.race([all, late]);
    } finally {
      clearTimeout(timer);
    }
    return [...outcomes];
  }
}
