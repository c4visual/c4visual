import {
  type AiInterviewNearLimit,
  type AiSettings,
  type InterviewBudgetState,
  OPEN_INTERVIEW_STATUSES,
} from "@c4visual/api-contract";
import { eq, inArray, max, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  aiBudgetCalls,
  aiInterviewUsage,
  aiMonthlyUsage,
  interviews,
  users,
} from "../db/schema.ts";
import { type BudgetPurpose, budgetReservation, ownMonthOf } from "./budget.ts";

/**
 * The limit that already refuses the smallest call of a report or draft, from the database alone
 * (nothing is sent; the token count request would send the content too): its lower bound is the
 * margin and the full output allowance (`budgetReservation` of no input). `null`: it may fit. The
 * reservation under locks (`reserveBudgetCall`) stays the authoritative check.
 */
export async function blockedBudget<P extends Exclude<BudgetPurpose, "interview">>(
  db: Database,
  settings: AiSettings,
  purpose: P,
  now: Date,
): Promise<P | `${P}_month` | "month" | null> {
  const [usage] = await db
    .select()
    .from(aiMonthlyUsage)
    .where(eq(aiMonthlyUsage.month, now.toISOString().slice(0, 7)));
  const least = budgetReservation(0, settings.maxOutputTokens);
  const own = ownMonthOf(purpose, settings, usage);
  if (least > own.limit) return purpose;
  if (least > own.monthlyLimit - own.used) return `${purpose}_month`;
  const all = (usage?.consumedTokens ?? 0) + (usage?.reservedTokens ?? 0);
  return least > settings.monthlyTokenLimit - all ? "month" : null;
}

/** From this share of its limit on, an interview counts as almost used up. */
export const BUDGET_WARNING_PERCENT = 80;

/**
 * An interview's token use against its limit, and whether its next call can fit: a plain read,
 * no locks and no provider request. The next call sends at least everything its previous call
 * sent (the conversation only grows), so the largest counted input so far is a lower bound of the
 * next reservation. `blocked` names the limit that already refuses that lower bound; the
 * reservation under locks (`reserveBudgetCall`) stays the authoritative check.
 */
export async function interviewBudgetState(
  db: Database,
  interviewId: string,
  settings: AiSettings,
  now: Date = new Date(),
): Promise<InterviewBudgetState> {
  const month = now.toISOString().slice(0, 7);
  const [[interview], [monthly], [largest]] = await Promise.all([
    db
      .select({
        consumed: aiInterviewUsage.consumedTokens,
        reserved: aiInterviewUsage.reservedTokens,
      })
      .from(aiInterviewUsage)
      .where(eq(aiInterviewUsage.interviewId, interviewId)),
    db
      .select({ consumed: aiMonthlyUsage.consumedTokens, reserved: aiMonthlyUsage.reservedTokens })
      .from(aiMonthlyUsage)
      .where(eq(aiMonthlyUsage.month, month)),
    db
      .select({ input: max(aiBudgetCalls.estimatedInputTokens) })
      .from(aiBudgetCalls)
      .where(eq(aiBudgetCalls.interviewId, interviewId)),
  ]);
  const usedTokens = (interview?.consumed ?? 0) + (interview?.reserved ?? 0);
  const monthUsed = (monthly?.consumed ?? 0) + (monthly?.reserved ?? 0);
  const nextCallTokens = budgetReservation(Number(largest?.input ?? 0), settings.maxOutputTokens);
  const blocked =
    nextCallTokens > settings.interviewTokenLimit - usedTokens
      ? "interview"
      : nextCallTokens > settings.monthlyTokenLimit - monthUsed
        ? "month"
        : null;
  return { usedTokens, limitTokens: settings.interviewTokenLimit, nextCallTokens, blocked };
}

/**
 * The admin page's list of open interviews that need attention: at BUDGET_WARNING_PERCENT of the
 * per-interview limit or more, or whose next call no longer fits it. Most used first, at most 50.
 */
export async function interviewsNearLimit(
  db: Database,
  settings: AiSettings,
): Promise<AiInterviewNearLimit[]> {
  const used = sql<number>`${aiInterviewUsage.consumedTokens} + ${aiInterviewUsage.reservedTokens}`;
  const largest = db
    .select({
      interviewId: aiBudgetCalls.interviewId,
      input: max(aiBudgetCalls.estimatedInputTokens).as("largest_input"),
    })
    .from(aiBudgetCalls)
    .groupBy(aiBudgetCalls.interviewId)
    .as("largest");
  const rows = await db
    .select({
      interviewId: interviews.id,
      department: interviews.department,
      status: interviews.status,
      participant: users.displayName,
      consumed: aiInterviewUsage.consumedTokens,
      reserved: aiInterviewUsage.reservedTokens,
      input: largest.input,
    })
    .from(aiInterviewUsage)
    .innerJoin(interviews, eq(interviews.id, aiInterviewUsage.interviewId))
    .innerJoin(users, eq(users.id, interviews.userId))
    .leftJoin(largest, eq(largest.interviewId, aiInterviewUsage.interviewId))
    .where(inArray(interviews.status, [...OPEN_INTERVIEW_STATUSES]))
    .orderBy(sql`${used} desc`, interviews.id);
  return rows
    .map((row) => {
      const usedTokens = Number(row.consumed) + Number(row.reserved);
      const blocked =
        budgetReservation(Number(row.input ?? 0), settings.maxOutputTokens) >
        settings.interviewTokenLimit - usedTokens;
      return {
        interviewId: row.interviewId,
        department: `org:${row.department}`,
        participant: row.participant,
        status: row.status,
        usedTokens,
        blocked,
      };
    })
    .filter(
      (row) =>
        row.blocked ||
        row.usedTokens * 100 >= settings.interviewTokenLimit * BUDGET_WARNING_PERCENT,
    )
    .slice(0, 50);
}
