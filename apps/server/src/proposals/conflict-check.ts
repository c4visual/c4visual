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

/** One check: the target head and the proposal head. */
export interface ConflictQuestion {
  readonly targetHead: string;
  readonly head: string;
}

export class ConflictCheck {
  private readonly outcomes = new Map<string, boolean>();
  private readonly max: number;

  constructor(max = CONFLICT_CHECK_CACHE_MAX) {
    this.max = max;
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

  /** {@link conflicts} for each question, at most `CONFLICT_CHECKS_IN_FLIGHT` at once, in order. */
  async conflictsOf(
    workspace: GitWorkspace,
    questions: readonly ConflictQuestion[],
  ): Promise<(boolean | undefined)[]> {
    const outcomes = new Array<boolean | undefined>(questions.length);
    let next = 0;
    const worker = async () => {
      while (next < questions.length) {
        const index = next++;
        outcomes[index] = await this.conflicts(workspace, questions[index] as ConflictQuestion);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONFLICT_CHECKS_IN_FLIGHT, questions.length) }, worker),
    );
    return outcomes;
  }
}
