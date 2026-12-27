import { AsyncLocalStorage } from "node:async_hooks";
import { ExpertsOnlyReason, type ProposalApproval } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import type { GitWorkspace } from "@c4visual/workspace";
import { inArray } from "drizzle-orm";
import { authorizeChange, type Principal, type Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { proposalDocumentChecks } from "../db/schema.ts";
import { approvesOf, givesWord } from "../documents/whose-word.ts";
import type { ModelService } from "../model/model-service.ts";
import type { ProposalLog } from "./core.ts";
import { type DocumentDecision, documentApprovalAt, fromScenario } from "./document-approval.ts";
import type { ProposalRow } from "./store.ts";

// What clients are told about who approves a proposal (ADR-0051): the decision of document-approval.ts, kept per pair of
// heads and worked out one after the other in the background. A read never compiles and never waits: without an answer
// for the present heads it says so and asks for one. Merges, declines and Rückfragen never read it.

/** Raise when the rule of document-approval.ts changes: every kept answer is then worked out anew. */
const RULE_VERSION = 2;

/** How long a pair that could not be worked out (a busy compile pool, a commit that is gone) is left alone. */
export const FAILED_CHECK_RETRY_MS = 60_000;

/** An open proposal and the two heads the answer is for. */
export interface ApprovalQuestion {
  readonly row: Pick<ProposalRow, "number" | "origin" | "sourceHead" | "ref" | "targetRef">;
  readonly head: string;
  /** `null` when the target branch is gone. */
  readonly targetHead: string | null;
}

export type KeptAnswer = (
  | { readonly department: string }
  | {
      readonly expertsOnly: ExpertsOnlyReason;
      /** With `conflict`: the department that could approve the proposal without it. */
      readonly conflictOf?: string;
    }
) & {
  /** Only from `decided`: the present heads could not be worked out, so this is an older answer or a stopgap. Never stored. */
  readonly failed?: true;
};

/** What stands for a pair that could not be worked out, until the next try. */
const FAILED: KeptAnswer = { expertsOnly: "content", failed: true };

/** The proposal has no branch to judge. */
class BranchGone extends Error {}

/** The newest answer there is, and whether it is for the present heads. */
export interface LatestAnswer {
  readonly answer: KeptAnswer | undefined;
  readonly current: boolean;
  /** The present heads could not be worked out: `answer` is an older one, or stands in for one. No client is told it. */
  readonly failed?: true;
}

/** After this many milliseconds a moved branch is looked at: several writes in a row make one look. */
const REFS_MOVED_MS = 2_000;

export interface ApprovalAnswersDeps {
  readonly db: Database;
  readonly models: ModelService;
  readonly workspace: () => Promise<GitWorkspace>;
  readonly log: ProposalLog;
  readonly now: () => Date;
}

export class ApprovalAnswers {
  private readonly deps: ApprovalAnswersDeps;
  /** The newest pair asked for of each proposal, in the order they were asked. */
  private readonly waiting = new Map<number, ApprovalQuestion & { readonly targetHead: string }>();
  /** Those of `waiting` about which nothing is known yet: they stand in front. */
  private readonly unanswered = new Set<number>();
  private readonly failed = new Map<number, { readonly pair: string; readonly until: number }>();
  /** What is being worked out now. */
  private current: string | undefined;
  private running: Promise<void> | undefined;
  /** Runs work outside the request that asked: its compiles are nobody's (`CompileCallers`). */
  private readonly outside = AsyncLocalStorage.snapshot();
  private stopped = false;
  private moved: ReturnType<typeof setTimeout> | undefined;
  private looking: Promise<void> | undefined;

  constructor(deps: ApprovalAnswersDeps) {
    this.deps = deps;
  }

  /**
   * The kept answers of `questions`, by number: one query. One without an answer for its heads is absent and is worked out
   * in the background.
   */
  async kept(questions: readonly ApprovalQuestion[]): Promise<ReadonlyMap<number, KeptAnswer>> {
    const latest = await this.latest(questions);
    return new Map(
      [...latest].flatMap(([number, { answer, current, failed }]) =>
        answer !== undefined && current && failed !== true ? [[number, answer] as const] : [],
      ),
    );
  }

  /**
   * Who decides on `questions` for the mails: as {@link kept}, but one that cannot be worked out keeps its older answer, else it
   * is the Experts' ({@link isFailed}), so nobody waits for it for ever.
   */
  async decided(questions: readonly ApprovalQuestion[]): Promise<ReadonlyMap<number, KeptAnswer>> {
    return new Map(
      [...(await this.latest(questions))].flatMap(([number, { answer, current, failed }]) =>
        answer !== undefined && current
          ? [[number, failed === true ? { ...answer, failed } : answer] as const]
          : [],
      ),
    );
  }

  private hasFailed(question: ApprovalQuestion & { readonly targetHead: string }): boolean {
    return this.failed.get(question.row.number)?.pair === pairOf(question);
  }

  /**
   * As {@link kept}, with the answer for older heads where the present ones are still being worked out: a list then keeps
   * an entry in its place instead of dropping it for a moment after every write. One that cannot be worked out keeps its older answer,
   * else it is the Experts', and nothing more is to come (`current`).
   */
  async latest(questions: readonly ApprovalQuestion[]): Promise<ReadonlyMap<number, LatestAnswer>> {
    const answers = new Map<number, LatestAnswer>();
    const settle = (number: number, answer: KeptAnswer) =>
      answers.set(number, { answer, current: true });
    const asked: (ApprovalQuestion & { targetHead: string })[] = [];
    for (const question of questions) {
      const { row, targetHead } = question;
      // Known without a look at the change.
      if (fromScenario(row)) settle(row.number, { expertsOnly: "scenario" });
      else if (targetHead === null) settle(row.number, { expertsOnly: "target" });
      else asked.push({ ...question, targetHead });
    }
    if (asked.length === 0) return answers;
    const rows = await this.deps.db
      .select()
      .from(proposalDocumentChecks)
      .where(
        inArray(
          proposalDocumentChecks.number,
          asked.map(({ row }) => row.number),
        ),
      );
    const stored = new Map(rows.map((row) => [row.number, row]));
    for (const question of asked) {
      const { number } = question.row;
      const row = stored.get(number);
      const answer = row === undefined ? undefined : answerOf(row);
      const current =
        answer !== undefined &&
        row?.head === question.head &&
        row.targetHead === question.targetHead &&
        row.version === this.version;
      // Before asking: a new try forgets that the last one failed only when it succeeds.
      const failed = !current && this.hasFailed(question);
      if (!current) this.ask(question, row === undefined);
      answers.set(
        number,
        failed ? { answer: answer ?? FAILED, current: true, failed } : { answer, current },
      );
    }
    return answers;
  }

  /**
   * A branch moved: soon `look` asks for the answers of every open proposal, so that the numbers and the mails do not depend on
   * somebody opening a list. Several moves in a row make one look.
   */
  refsMoved(look: () => Promise<unknown>): void {
    if (this.stopped || this.moved !== undefined) return;
    this.moved = setTimeout(() => {
      this.moved = undefined;
      this.looking = this.outside(look)
        .then(() => undefined)
        .catch((error: unknown) => {
          this.deps.log.warn({ err: error }, "open proposals not looked at");
        })
        .finally(() => {
          this.looking = undefined;
        });
    }, REFS_MOVED_MS);
    this.moved.unref();
  }

  /** Waits until nothing is being worked out (tests), or until the check under way ends once stopped. */
  async idle(): Promise<void> {
    await this.looking;
    while (this.running !== undefined) await this.running;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.moved);
    this.moved = undefined;
    this.waiting.clear();
    await this.idle();
  }

  private get version(): string {
    return `${RULE_VERSION}.${this.deps.models.engineVersion}`;
  }

  /** `first`: nothing is known about the proposal yet, so it goes before those that are only looked at again. */
  private ask(question: ApprovalQuestion & { readonly targetHead: string }, first = false): void {
    if (this.stopped) return;
    const { number } = question.row;
    const pair = pairOf(question);
    if (this.current === pair) return;
    const failure = this.failed.get(number);
    if (failure?.pair === pair && this.deps.now().getTime() < failure.until) return;
    if (first && !this.waiting.has(number)) {
      const others = [...this.waiting];
      const known = others.findIndex(([other]) => !this.unanswered.has(other));
      others.splice(known === -1 ? others.length : known, 0, [number, question]);
      this.waiting.clear();
      for (const [other, waiting] of others) this.waiting.set(other, waiting);
      this.unanswered.add(number);
    } else this.waiting.set(number, question);
    this.start();
  }

  private start(): void {
    this.running ??= this.outside(() => this.work()).finally(() => {
      this.running = undefined;
      // Asked while the last one ended.
      if (this.waiting.size > 0 && !this.stopped) this.start();
    });
  }

  /** One after the other, so a merge with many open proposals never takes the compile pool from the people working. */
  private async work(): Promise<void> {
    // After the read that asked.
    await new Promise((resolve) => setImmediate(resolve));
    for (let next = this.next(); next !== undefined; next = this.next()) {
      this.current = pairOf(next);
      try {
        await this.check(next);
        this.failed.delete(next.row.number);
      } catch (error) {
        const { number } = next.row;
        const until = this.deps.now().getTime() + FAILED_CHECK_RETRY_MS;
        this.failed.set(number, { pair: this.current, until });
        if (!(error instanceof BranchGone))
          this.deps.log.warn({ err: error, number }, "proposal approval not checked");
      } finally {
        this.current = undefined;
      }
    }
  }

  /**
   * The department that could approve a proposal in conflict: whatever it changed since it left its target is judged by the
   * same rule, as if the target had stayed where it was.
   */
  private async withoutConflict(
    { row, head, targetHead }: ApprovalQuestion & { readonly targetHead: string },
    decision: DocumentDecision,
  ): Promise<string | null> {
    if ("department" in decision || decision.expertsOnly !== "conflict") return null;
    const { models } = this.deps;
    const base = await models.mergeBase(targetHead, head);
    if (base === null) return null;
    const workspace = await this.deps.workspace();
    const own = await documentApprovalAt({ workspace, models }, row, { head, targetHead: base });
    return "department" in own ? own.department : null;
  }

  private next(): (ApprovalQuestion & { readonly targetHead: string }) | undefined {
    const [question] = this.waiting.values();
    if (question === undefined || this.stopped) return undefined;
    this.waiting.delete(question.row.number);
    this.unanswered.delete(question.row.number);
    return question;
  }

  private async check(question: ApprovalQuestion & { readonly targetHead: string }): Promise<void> {
    const { db, models, now } = this.deps;
    const { row, head, targetHead } = question;
    const workspace = await this.deps.workspace();
    // Either moved while this one waited: nobody will ask for the old pair again.
    const [branch, target] = await workspace.resolveAll([
      `refs/heads/${row.ref}`,
      `refs/heads/${row.targetRef}`,
    ]);
    // A partial restore, or closed at this moment: this pair never gets an answer, and nobody waits for one.
    if (branch === null) throw new BranchGone();
    if (branch !== head || target !== targetHead) return;
    const decision = await documentApprovalAt({ workspace, models }, row, { head, targetHead });
    const values = {
      head,
      targetHead,
      version: this.version,
      ...columnsOf(decision),
      conflictDepartment: await this.withoutConflict(question, decision),
      checkedAt: now(),
    };
    await db
      .insert(proposalDocumentChecks)
      .values({ number: row.number, ...values })
      .onConflictDoUpdate({ target: proposalDocumentChecks.number, set: values });
  }
}

/** What the mails and the lists ask of a kept answer: whose the proposal is, and whether it conflicts with its target. */
export function approverOf(
  answer: KeptAnswer | undefined,
): { readonly department: string; readonly conflict: boolean } | undefined {
  if (answer === undefined) return undefined;
  if ("department" in answer) return { department: answer.department, conflict: false };
  return answer.conflictOf === undefined
    ? undefined
    : { department: answer.conflictOf, conflict: true };
}

/**
 * The answer as the contract tells it to `principal`: who approves the proposal, and whether that includes the caller, asked of
 * the function that authorizes the merge. `asksExperts`: whether the department has nobody else to ask than the author.
 */
export function proposalApprovalOf(
  answer: KeptAnswer | undefined,
  principal: Principal,
  transport: Transport,
  target: string,
  asksExperts: (department: string) => boolean,
): ProposalApproval {
  const department = answer !== undefined && "department" in answer ? answer.department : undefined;
  const verdict = authorizeChange(principal, {
    action: "merge",
    target,
    paths: [],
    transport,
    documentsOf: department,
  });
  const { role, departments, tokenId } = principal;
  const rights = {
    ...(verdict.allowed ? { allowed: true } : { allowed: false, refusal: verdict.reason }),
    approves: approvesOf({ role, departments, counts: givesWord({ tokenId, transport }) }),
  };
  if (answer === undefined) return { by: "checking", ...rights };
  return "department" in answer
    ? {
        by: "department",
        department: `org:${answer.department}` as OrgKey,
        ...(asksExperts(answer.department) ? { asksExperts: true } : {}),
        ...rights,
      }
    : { by: "experts", reason: answer.expertsOnly, ...rights };
}

/** Whether the answer only stands in for one that could not be worked out. */
export const isFailed = (answer: KeptAnswer): boolean => answer.failed === true;

function pairOf({ row, head, targetHead }: ApprovalQuestion): string {
  return `${row.number} ${head} ${targetHead}`;
}

function columnsOf(decision: DocumentDecision) {
  return "department" in decision
    ? { department: decision.department, expertsOnly: null }
    : { department: null, expertsOnly: decision.expertsOnly };
}

function answerOf(row: typeof proposalDocumentChecks.$inferSelect): KeptAnswer | undefined {
  if (row.department !== null) return { department: row.department };
  const reason = ExpertsOnlyReason.safeParse(row.expertsOnly);
  if (!reason.success) return undefined;
  return {
    expertsOnly: reason.data,
    ...(row.conflictDepartment === null ? {} : { conflictOf: row.conflictDepartment }),
  };
}
