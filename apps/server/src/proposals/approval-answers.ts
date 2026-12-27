import { AsyncLocalStorage } from "node:async_hooks";
import { ExpertsOnlyReason, type ProposalApproval } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import type { GitWorkspace } from "@c4visual/workspace";
import { inArray } from "drizzle-orm";
import { authorizeChange, type Principal, type Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { proposalDocumentChecks } from "../db/schema.ts";
import type { ModelService } from "../model/model-service.ts";
import type { ProposalLog } from "./core.ts";
import { type DocumentDecision, documentApprovalAt, fromScenario } from "./document-approval.ts";
import type { ProposalRow } from "./store.ts";

// What clients are told about who approves a proposal (ADR-0051): the decision of document-approval.ts, kept per pair of
// heads and worked out one after the other in the background. A read never compiles and never waits: without an answer
// for the present heads it says so and asks for one. Merges, declines and Rückfragen never read it.

/** Raise when the rule of document-approval.ts changes: every kept answer is then worked out anew. */
const RULE_VERSION = 1;

/** How long a pair that could not be worked out (a busy compile pool, a commit that is gone) is left alone. */
export const FAILED_CHECK_RETRY_MS = 60_000;

/** An open proposal and the two heads the answer is for. */
export interface ApprovalQuestion {
  readonly row: Pick<ProposalRow, "number" | "origin" | "sourceHead" | "ref" | "targetRef">;
  readonly head: string;
  /** `null` when the target branch is gone. */
  readonly targetHead: string | null;
}

export type KeptAnswer =
  { readonly department: string } | { readonly expertsOnly: ExpertsOnlyReason };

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
  private readonly failed = new Map<number, { readonly pair: string; readonly until: number }>();
  /** What is being worked out now. */
  private current: string | undefined;
  private running: Promise<void> | undefined;
  /** Runs work outside the request that asked: its compiles are nobody's (`CompileCallers`). */
  private readonly outside = AsyncLocalStorage.snapshot();
  private stopped = false;

  constructor(deps: ApprovalAnswersDeps) {
    this.deps = deps;
  }

  /**
   * The kept answers of `questions`, by number: one query. One without an answer for its heads is absent and is worked out
   * in the background.
   */
  async kept(questions: readonly ApprovalQuestion[]): Promise<ReadonlyMap<number, KeptAnswer>> {
    const answers = new Map<number, KeptAnswer>();
    const asked: (ApprovalQuestion & { targetHead: string })[] = [];
    for (const question of questions) {
      const { row, targetHead } = question;
      // Known without a look at the change.
      if (fromScenario(row)) answers.set(row.number, { expertsOnly: "scenario" });
      else if (targetHead === null) answers.set(row.number, { expertsOnly: "target" });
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
      const answer =
        row !== undefined &&
        row.head === question.head &&
        row.targetHead === question.targetHead &&
        row.version === this.version
          ? answerOf(row)
          : undefined;
      if (answer === undefined) this.ask(question);
      else answers.set(number, answer);
    }
    return answers;
  }

  /** Waits until nothing is being worked out (tests), or until the check under way ends once stopped. */
  async idle(): Promise<void> {
    while (this.running !== undefined) await this.running;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.waiting.clear();
    await this.idle();
  }

  private get version(): string {
    return `${RULE_VERSION}.${this.deps.models.engineVersion}`;
  }

  private ask(question: ApprovalQuestion & { readonly targetHead: string }): void {
    if (this.stopped) return;
    const { number } = question.row;
    const pair = pairOf(question);
    if (this.current === pair) return;
    const failure = this.failed.get(number);
    if (failure?.pair === pair && this.deps.now().getTime() < failure.until) return;
    this.waiting.set(number, question);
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
        this.deps.log.warn({ err: error, number }, "proposal approval not checked");
      } finally {
        this.current = undefined;
      }
    }
  }

  private next(): (ApprovalQuestion & { readonly targetHead: string }) | undefined {
    const [question] = this.waiting.values();
    if (question === undefined || this.stopped) return undefined;
    this.waiting.delete(question.row.number);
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
    if (branch !== head || target !== targetHead) return;
    const decision = await documentApprovalAt({ workspace, models }, row, { head, targetHead });
    const values = {
      head,
      targetHead,
      version: this.version,
      ...columnsOf(decision),
      checkedAt: now(),
    };
    await db
      .insert(proposalDocumentChecks)
      .values({ number: row.number, ...values })
      .onConflictDoUpdate({ target: proposalDocumentChecks.number, set: values });
  }
}

/**
 * The answer as the contract tells it to `principal`: who approves the proposal, and whether that includes the caller, asked of
 * the function that authorizes the merge.
 */
export function proposalApprovalOf(
  answer: KeptAnswer | undefined,
  principal: Principal,
  transport: Transport,
  target: string,
): ProposalApproval {
  const department = answer !== undefined && "department" in answer ? answer.department : undefined;
  const verdict = authorizeChange(principal, {
    action: "merge",
    target,
    paths: [],
    transport,
    documentsOf: department,
  });
  const rights = verdict.allowed ? { allowed: true } : { allowed: false, refusal: verdict.reason };
  if (answer === undefined) return { by: "checking", ...rights };
  return "department" in answer
    ? { by: "department", department: `org:${answer.department}` as OrgKey, ...rights }
    : { by: "experts", reason: answer.expertsOnly, ...rights };
}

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
  return reason.success ? { expertsOnly: reason.data } : undefined;
}
