import { AiSettings } from "@c4visual/api-contract";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.ts";
import { aiBudgetCalls, aiInterviewUsage, aiMonthlyUsage, aiSettings } from "../db/schema.ts";
import {
  type CountBudgetTokens,
  type FrozenBudgetRequest,
  freezeBudgetRequest,
  type KnownBudgetUsage,
  usageTokens,
} from "./budget-request.ts";

/** Conservative application policy, not a proven provider billing/token bound. */
export const BUDGET_INPUT_MARGIN_PERCENT = 10;
export const BUDGET_INPUT_MARGIN_TOKENS = 256;
export const BUDGET_RESERVATION_TTL_MS = 10 * 60_000;
export type BudgetCall = typeof aiBudgetCalls.$inferSelect;
/** What one call reserves: the counted input, its margin and the full output allowance. */
export function budgetReservation(estimatedInputTokens: number, maxOutputTokens: number): number {
  return (
    estimatedInputTokens +
    Math.ceil((estimatedInputTokens * BUDGET_INPUT_MARGIN_PERCENT) / 100) +
    BUDGET_INPUT_MARGIN_TOKENS +
    maxOutputTokens
  );
}
export type BudgetAdmission =
  | { readonly kind: "admitted"; readonly call: BudgetCall; readonly request: FrozenBudgetRequest }
  | { readonly kind: "duplicate"; readonly call: BudgetCall }
  | {
      readonly kind:
        | "invalid_request"
        | "count_failed"
        | "call_conflict"
        | "policy_changed"
        | "ai_disabled";
    }
  | {
      readonly kind: "budget_exhausted";
      readonly scope: "interview" | "month" | "report" | "report_month";
    };
/**
 * What a call is for: an interview turn (its accounting id the session's UUID, its limit
 * `interviewTokenLimit`), or a value stream report (ADR-0045: its accounting id the report's id,
 * its limits `reportTokenLimit` and, for all reports of the month, `reportMonthlyTokenLimit`). Both
 * count against the install's `monthlyTokenLimit`.
 */
export type BudgetPurpose = "interview" | "report";
const uuid = z.uuid();

function duplicate(call: BudgetCall, interviewId: string, hash: string): BudgetAdmission {
  return call.interviewId === interviewId && call.requestHash === hash
    ? { kind: "duplicate", call }
    : { kind: "call_conflict" };
}
/** SQL row locks, always month → interview → call. No process-local mutex guards capacity. */
async function lockUsage(db: Database, month: string, interviewId: string) {
  const [monthly] = await db
    .select()
    .from(aiMonthlyUsage)
    .where(eq(aiMonthlyUsage.month, month))
    .for("update");
  const [interview] = await db
    .select()
    .from(aiInterviewUsage)
    .where(eq(aiInterviewUsage.interviewId, interviewId))
    .for("update");
  if (!monthly || !interview) throw new Error("Missing budget accounting row");
  return { monthly, interview };
}

/** No successful return except admitted permits a NEW generation. Never retry generation on duplicate. */
export async function reserveBudgetCall(
  db: Database,
  input: {
    readonly callId: string;
    readonly interviewId: string;
    readonly request: unknown;
    readonly count: CountBudgetTokens;
    readonly now?: () => Date;
    /** Default `interview`; `interviewId` is then the session's UUID, else the report's id. */
    readonly purpose?: BudgetPurpose;
  },
): Promise<BudgetAdmission> {
  const purpose = input.purpose ?? "interview";
  const { callId, interviewId, count, now: suppliedClock } = input;
  if (!uuid.safeParse(callId).success || !uuid.safeParse(interviewId).success)
    return { kind: "invalid_request" };
  let frozen: ReturnType<typeof freezeBudgetRequest>;
  try {
    frozen = freezeBudgetRequest(input.request);
  } catch {
    return { kind: "invalid_request" };
  }
  const [existing] = await db.select().from(aiBudgetCalls).where(eq(aiBudgetCalls.id, callId));
  if (existing) return duplicate(existing, interviewId, frozen.hash);
  const [configured] = await db
    .select({ settings: aiSettings.settings })
    .from(aiSettings)
    .where(eq(aiSettings.id, 1));
  if (!configured) return { kind: "ai_disabled" };
  const settings = AiSettings.parse(configured.settings);
  if (!settings.enabled) return { kind: "ai_disabled" };
  if (
    frozen.request.model !== settings.model ||
    frozen.request.max_tokens > settings.maxOutputTokens
  )
    return { kind: "policy_changed" };
  let estimatedInputTokens: number;
  try {
    estimatedInputTokens = await count(frozen.request);
    if (!Number.isSafeInteger(estimatedInputTokens) || estimatedInputTokens < 0)
      throw new Error("Invalid count");
  } catch {
    return { kind: "count_failed" };
  }
  const reservedTokens = budgetReservation(estimatedInputTokens, frozen.request.max_tokens);
  if (!Number.isSafeInteger(reservedTokens)) return { kind: "count_failed" };
  const clock = suppliedClock ?? (() => new Date());
  // Re-evaluate the month after waiting for locks; a boundary retry reuses the same frozen count.
  for (let attempt = 0; attempt < 3; attempt++) {
    const initial = clock();
    if (!Number.isFinite(initial.getTime())) return { kind: "invalid_request" };
    const month = initial.toISOString().slice(0, 7);
    const result = await db.transaction(async (tx): Promise<BudgetAdmission | "month_changed"> => {
      const [policy] = await tx.select().from(aiSettings).where(eq(aiSettings.id, 1)).for("share");
      const live = AiSettings.parse(policy?.settings);
      if (!live.enabled) return { kind: "ai_disabled" };
      if (frozen.request.model !== live.model || frozen.request.max_tokens > live.maxOutputTokens)
        return { kind: "policy_changed" };
      await tx.insert(aiMonthlyUsage).values({ month }).onConflictDoNothing();
      // Acquire the monthly lock before inserting/locking the interview row too.
      await tx.select().from(aiMonthlyUsage).where(eq(aiMonthlyUsage.month, month)).for("update");
      await tx.insert(aiInterviewUsage).values({ interviewId: interviewId }).onConflictDoNothing();
      const { monthly, interview } = await lockUsage(tx, month, interviewId);
      const now = clock();
      if (!Number.isFinite(now.getTime())) return { kind: "invalid_request" };
      if (now.toISOString().slice(0, 7) !== month) return "month_changed";

      const [prior] = await tx.select().from(aiBudgetCalls).where(eq(aiBudgetCalls.id, callId));
      if (prior) return duplicate(prior, interviewId, frozen.hash);
      const ownLimit = purpose === "report" ? live.reportTokenLimit : live.interviewTokenLimit;
      if (reservedTokens > ownLimit - interview.consumedTokens - interview.reservedTokens)
        return { kind: "budget_exhausted", scope: purpose === "report" ? "report" : "interview" };
      if (
        purpose === "report" &&
        reservedTokens >
          live.reportMonthlyTokenLimit - monthly.reportConsumedTokens - monthly.reportReservedTokens
      )
        return { kind: "budget_exhausted", scope: "report_month" };
      if (reservedTokens > live.monthlyTokenLimit - monthly.consumedTokens - monthly.reservedTokens)
        return { kind: "budget_exhausted", scope: "month" };
      const [call] = await tx
        .insert(aiBudgetCalls)
        .values({
          id: callId,
          interviewId: interviewId,
          month,
          model: frozen.request.model,
          purpose,
          requestHash: frozen.hash,
          estimatedInputTokens,
          maximumOutputTokens: frozen.request.max_tokens,
          reservedTokens,
          interviewLimit: ownLimit,
          monthlyLimit: live.monthlyTokenLimit,
          createdAt: now,
          expiresAt: new Date(now.getTime() + BUDGET_RESERVATION_TTL_MS),
        })
        .onConflictDoNothing()
        .returning();
      // Another month/interview can race on the same global id; no counters have changed yet.
      if (!call) {
        const [winner] = await tx.select().from(aiBudgetCalls).where(eq(aiBudgetCalls.id, callId));
        if (!winner) throw new Error("Missing budget call after conflict");
        return duplicate(winner, interviewId, frozen.hash);
      }
      await tx
        .update(aiMonthlyUsage)
        .set({
          reservedTokens: sql`${aiMonthlyUsage.reservedTokens} + ${reservedTokens}`,
          ...(purpose === "report"
            ? {
                reportReservedTokens: sql`${aiMonthlyUsage.reportReservedTokens} + ${reservedTokens}`,
              }
            : {}),
        })
        .where(eq(aiMonthlyUsage.month, month));
      await tx
        .update(aiInterviewUsage)
        .set({ reservedTokens: sql`${aiInterviewUsage.reservedTokens} + ${reservedTokens}` })
        .where(eq(aiInterviewUsage.interviewId, interviewId));
      return { kind: "admitted", call, request: frozen.request };
    });
    if (result !== "month_changed") return result;
  }
  return { kind: "policy_changed" };
}

async function lockCall(db: Database, identity: BudgetCall) {
  await lockUsage(db, identity.month, identity.interviewId);
  const [call] = await db
    .select()
    .from(aiBudgetCalls)
    .where(eq(aiBudgetCalls.id, identity.id))
    .for("update");
  if (!call) throw new Error("Missing budget call");
  return call;
}
/** Move this call's reserved/charged balance in both ledgers under the common ordered locks. */
async function changeCharge(db: Database, call: BudgetCall, charged: number) {
  const removeReserved = call.state === "reserved" ? call.reservedTokens : 0;
  const delta = charged - call.chargedTokens;
  await db
    .update(aiMonthlyUsage)
    .set({
      reservedTokens: sql`${aiMonthlyUsage.reservedTokens} - ${removeReserved}`,
      consumedTokens: sql`${aiMonthlyUsage.consumedTokens} + ${delta}`,
      ...(call.purpose === "report"
        ? {
            reportReservedTokens: sql`${aiMonthlyUsage.reportReservedTokens} - ${removeReserved}`,
            reportConsumedTokens: sql`${aiMonthlyUsage.reportConsumedTokens} + ${delta}`,
          }
        : {}),
    })
    .where(eq(aiMonthlyUsage.month, call.month));
  await db
    .update(aiInterviewUsage)
    .set({
      reservedTokens: sql`${aiInterviewUsage.reservedTokens} - ${removeReserved}`,
      consumedTokens: sql`${aiInterviewUsage.consumedTokens} + ${delta}`,
    })
    .where(eq(aiInterviewUsage.interviewId, call.interviewId));
}

export type BudgetSettlement =
  | {
      readonly kind: "settled" | "duplicate";
      readonly chargedTokens: number;
      readonly actualTokens: number;
      readonly overshootTokens: number;
    }
  | { readonly kind: "not_found" | "usage_conflict" };
/** Complete final usage only. Never count intermediate streaming events as separate settlements. */
export async function settleBudgetCall(
  db: Database,
  callId: string,
  usage: KnownBudgetUsage,
  now: Date = new Date(),
): Promise<BudgetSettlement> {
  const actualUsage = {
    inputTokens: usage.inputTokens,
    cacheReadInputTokens: usage.cacheReadInputTokens,
    cacheCreationInputTokens: usage.cacheCreationInputTokens,
    outputTokens: usage.outputTokens,
  };
  const actualTokens = usageTokens(actualUsage);
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid budget clock");
  if (!uuid.safeParse(callId).success) return { kind: "not_found" };
  const [identity] = await db.select().from(aiBudgetCalls).where(eq(aiBudgetCalls.id, callId));
  if (!identity) return { kind: "not_found" };
  return db.transaction(async (tx) => {
    const call = await lockCall(tx, identity);
    if (call.state === "settled") {
      const same =
        call.actualUsage !== null &&
        Object.entries(actualUsage).every(
          ([key, value]) => call.actualUsage?.[key as keyof KnownBudgetUsage] === value,
        );
      return same
        ? {
            kind: "duplicate",
            chargedTokens: call.chargedTokens,
            actualTokens,
            overshootTokens: call.overshootTokens,
          }
        : { kind: "usage_conflict" };
    }
    const uncertain = call.state === "unknown" || call.expiresAt.getTime() <= now.getTime();
    const chargedTokens = uncertain ? Math.max(call.reservedTokens, actualTokens) : actualTokens;
    const overshootTokens = Math.max(0, actualTokens - call.reservedTokens);
    await changeCharge(tx, call, chargedTokens);
    await tx
      .update(aiBudgetCalls)
      .set({ state: "settled", chargedTokens, actualUsage, overshootTokens })
      .where(eq(aiBudgetCalls.id, call.id));
    return { kind: "settled", chargedTokens, actualTokens, overshootTokens };
  });
}

/** Select candidates UNLOCKED; every mutation reacquires month → interview → call, safe across servers. */
export async function expireBudgetReservations(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  const due = await db
    .select()
    .from(aiBudgetCalls)
    .where(and(eq(aiBudgetCalls.state, "reserved"), lte(aiBudgetCalls.expiresAt, now)))
    .orderBy(asc(aiBudgetCalls.expiresAt), asc(aiBudgetCalls.id))
    .limit(1000);
  let expired = 0;
  for (const identity of due)
    expired += await db.transaction(async (tx) => {
      const call = await lockCall(tx, identity);
      if (call.state !== "reserved" || call.expiresAt.getTime() > now.getTime()) return 0;
      await changeCharge(tx, call, call.reservedTokens);
      await tx
        .update(aiBudgetCalls)
        .set({ state: "unknown", chargedTokens: call.reservedTokens })
        .where(eq(aiBudgetCalls.id, call.id));
      return 1;
    });
  return expired;
}

/** Generic orchestration seam: no SDK/client, provider call, session write or deterministic submit here. */
export async function runBudgetedCall<T>(
  db: Database,
  input: Parameters<typeof reserveBudgetCall>[1] & {
    readonly generate: (
      request: FrozenBudgetRequest,
    ) => Promise<{ readonly value: T; readonly usage?: KnownBudgetUsage }>;
  },
) {
  const { generate, now: suppliedClock } = input;
  const clock = suppliedClock ?? (() => new Date());
  const admission = await reserveBudgetCall(db, input);
  if (admission.kind !== "admitted") return admission;
  const generationTime = clock().getTime();
  if (!Number.isFinite(generationTime) || generationTime >= admission.call.expiresAt.getTime())
    return { kind: "reservation_expired" as const };
  let generated: { readonly value: T; readonly usage?: KnownBudgetUsage };
  try {
    generated = await generate(admission.request);
  } catch {
    return { kind: "generation_failed" as const, callId: admission.call.id };
  }
  // A crash or missing/invalid final usage leaves the durable reserve charged until expiry.
  if (generated.usage === undefined)
    return { kind: "usage_unknown" as const, value: generated.value, callId: admission.call.id };
  const settlement = await settleBudgetCall(db, admission.call.id, generated.usage, clock());
  if (settlement.kind === "not_found" || settlement.kind === "usage_conflict")
    return { kind: "accounting_conflict" as const, callId: admission.call.id };
  return {
    kind: "completed" as const,
    value: generated.value,
    callId: admission.call.id,
    settlement,
  };
}
