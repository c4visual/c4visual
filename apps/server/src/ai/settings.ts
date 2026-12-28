import {
  AI_DATA_NOTICE_FIELDS,
  AiSettings,
  type AiSettingsResponse,
  type AiUses,
  INTERVIEW_NOTICE_VERSION,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { aiMonthlyUsage, aiSettings } from "../db/schema.ts";
import { defaultAiSettings } from "./defaults.ts";

/**
 * Initializes once without replacing a concurrent admin update or a persisted model. The row is
 * never deleted, so a read that finds it needs no insert: one statement, as on every observed
 * event of an interview turn.
 */
export async function readAiSettings(db: Database, defaultModel?: string): Promise<AiSettings> {
  const select = () =>
    db.select({ settings: aiSettings.settings }).from(aiSettings).where(eq(aiSettings.id, 1));
  const [found] = await select();
  if (found) return AiSettings.parse(found.settings);
  await db
    .insert(aiSettings)
    .values({ id: 1, settings: AiSettings.parse(defaultAiSettings(defaultModel)) })
    .onConflictDoNothing();
  const [row] = await select();
  return AiSettings.parse(row?.settings);
}

/** Which AI uses with a switch of their own are on: never while the main switch or the key is missing. */
export function aiUses(settings: AiSettings, keyConfigured: boolean): AiUses {
  const available = settings.enabled && keyConfigured;
  return {
    documentDrafts: available && settings.documentDraftsEnabled,
    processDrafts: available && settings.processDraftsEnabled,
  };
}

export async function describeAiSettings(
  db: Database,
  keyConfigured: boolean,
  defaultModel?: string,
  now: Date = new Date(),
): Promise<AiSettingsResponse> {
  const settings = await readAiSettings(db, defaultModel);
  const month = now.toISOString().slice(0, 7);
  const [usage] = await db
    .select({
      consumedTokens: aiMonthlyUsage.consumedTokens,
      reservedTokens: aiMonthlyUsage.reservedTokens,
      reportConsumedTokens: aiMonthlyUsage.reportConsumedTokens,
      reportReservedTokens: aiMonthlyUsage.reportReservedTokens,
      draftConsumedTokens: aiMonthlyUsage.draftConsumedTokens,
      draftReservedTokens: aiMonthlyUsage.draftReservedTokens,
    })
    .from(aiMonthlyUsage)
    .where(eq(aiMonthlyUsage.month, month));
  const availability = !settings.enabled
    ? "disabled"
    : !keyConfigured
      ? "missing_key"
      : "available";
  return {
    settings,
    keyConfigured,
    aiAvailable: availability === "available",
    availability,
    usage: {
      month,
      consumedTokens: usage?.consumedTokens ?? 0,
      reservedTokens: usage?.reservedTokens ?? 0,
      reportConsumedTokens: usage?.reportConsumedTokens ?? 0,
      reportReservedTokens: usage?.reportReservedTokens ?? 0,
      draftConsumedTokens: usage?.draftConsumedTokens ?? 0,
      draftReservedTokens: usage?.draftReservedTokens ?? 0,
    },
    dataNotice: {
      version: INTERVIEW_NOTICE_VERSION,
      provider: "Anthropic",
      fields: [...AI_DATA_NOTICE_FIELDS],
      retention: settings.retention,
    },
  };
}
