import { asc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.ts";
import { aiBudgetCalls, interviewTurns } from "../../db/schema.ts";
/** Read actual ledgers without counting, settling or assigning zero to missing final usage. */
export async function workflowAccounting(db: Database, interviewId: string) {
  const [calls, turns] = await Promise.all([
    db
      .select()
      .from(aiBudgetCalls)
      .where(eq(aiBudgetCalls.interviewId, interviewId))
      .orderBy(asc(aiBudgetCalls.createdAt), asc(aiBudgetCalls.id)),
    db
      .select({ id: interviewTurns.id, status: interviewTurns.status })
      .from(interviewTurns)
      .where(eq(interviewTurns.interviewId, interviewId))
      .orderBy(asc(interviewTurns.id)),
  ]);
  const sum = (values: readonly number[]) =>
    values.reduce((total, value) => total + BigInt(value), 0n).toString();
  const known = calls.filter((c) => c.actualUsage !== null);
  return {
    units: "tokens" as const,
    currency: "not_computed" as const,
    turnCountBasis: "all_durable_turn_records" as const,
    turnRecords: turns,
    callCount: calls.length,
    calls: calls.map((c) => ({
      id: c.id,
      month: c.month,
      model: c.model,
      requestHash: c.requestHash,
      state: c.state,
      estimatedInputTokens: c.estimatedInputTokens,
      maximumOutputTokens: c.maximumOutputTokens,
      reservedTokens: c.reservedTokens,
      chargedTokens: c.chargedTokens,
      overshootTokens: c.overshootTokens,
      actualUsage: c.actualUsage,
      createdAt: c.createdAt.toISOString(),
      expiresAt: c.expiresAt.toISOString(),
    })),
    totals: {
      numericEncoding: "decimal_strings" as const,
      reservedTokens: sum(calls.map((c) => c.reservedTokens)),
      outstandingReservedTokens: sum(
        calls.filter((c) => c.state === "reserved").map((c) => c.reservedTokens),
      ),
      chargedTokens: sum(calls.map((c) => c.chargedTokens)),
      overshootTokens: sum(calls.map((c) => c.overshootTokens)),
      reservedCalls: calls.filter((c) => c.state === "reserved").length,
      unknownCalls: calls.filter((c) => c.state === "unknown").length,
      settledCalls: calls.filter((c) => c.state === "settled").length,
      callsWithKnownUsage: known.length,
      callsWithoutKnownUsage: calls.length - known.length,
      knownUsageSubtotal: {
        inputTokens: sum(known.map((c) => c.actualUsage?.inputTokens ?? 0)),
        cacheReadInputTokens: sum(known.map((c) => c.actualUsage?.cacheReadInputTokens ?? 0)),
        cacheCreationInputTokens: sum(
          known.map((c) => c.actualUsage?.cacheCreationInputTokens ?? 0),
        ),
        outputTokens: sum(known.map((c) => c.actualUsage?.outputTokens ?? 0)),
      },
      completeUsage: calls.every((c) => c.actualUsage !== null),
    },
  };
}
