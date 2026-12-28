import { AiSettings, type AiUseSwitch, type AiSettings as Settings } from "@c4visual/api-contract";

export const EDITABLE_NUMBERS = [
  "interviewTokenLimit",
  "monthlyTokenLimit",
  "reportTokenLimit",
  "reportMonthlyTokenLimit",
  "draftTokenLimit",
  "draftMonthlyTokenLimit",
  "invitationExpiryDays",
  "closedProposalTranscriptDays",
] as const;
export type NumberField = (typeof EDITABLE_NUMBERS)[number];
export type SettingsDraft = { enabled: boolean; model: string } & Record<AiUseSwitch, boolean> &
  Record<NumberField, string>;
export type FieldErrors = Partial<
  Record<keyof SettingsDraft, "model" | "tokens" | "days" | "output">
>;
export function settingsDraft(settings: Settings): SettingsDraft {
  return {
    enabled: settings.enabled,
    documentDraftsEnabled: settings.documentDraftsEnabled,
    processDraftsEnabled: settings.processDraftsEnabled,
    model: settings.model,
    interviewTokenLimit: String(settings.interviewTokenLimit),
    monthlyTokenLimit: String(settings.monthlyTokenLimit),
    reportTokenLimit: String(settings.reportTokenLimit),
    reportMonthlyTokenLimit: String(settings.reportMonthlyTokenLimit),
    draftTokenLimit: String(settings.draftTokenLimit),
    draftMonthlyTokenLimit: String(settings.draftMonthlyTokenLimit),
    invitationExpiryDays: String(settings.retention.invitationExpiryDays),
    closedProposalTranscriptDays: String(settings.retention.closedProposalTranscriptDays),
  };
}
/**
 * The draft once the saved settings changed from `before` to `after` (a reload, another admin's
 * save): a field the admin left as it was loaded takes the new value, an edited one stays.
 */
export function rebaseSettingsDraft(
  draft: SettingsDraft,
  before: Settings,
  after: Settings,
): SettingsDraft {
  const old = settingsDraft(before);
  const next = settingsDraft(after);
  const keys = Object.keys(next) as (keyof SettingsDraft)[];
  return Object.fromEntries(
    keys.map((key) => [key, draft[key] === old[key] ? next[key] : draft[key]]),
  ) as SettingsDraft;
}
/** Full replacement preserves server-owned policy fields absent from the approved form. */
export function settingsRequest(
  base: Settings,
  draft: SettingsDraft,
): { settings: Settings; errors?: never } | { errors: FieldErrors; settings?: never } {
  const errors: FieldErrors = {};
  const stored = settingsDraft(base);
  if (!AiSettings.shape.model.safeParse(draft.model).success) errors.model = "model";
  for (const key of EDITABLE_NUMBERS) {
    const value = Number(draft[key]);
    const days = key.endsWith("Days");
    if (
      !/^\d+$/.test(draft[key]) ||
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > (days ? 3650 : 1_000_000_000)
    )
      errors[key] = days ? "days" : "tokens";
    // What is stored already is no error: its field may not be shown (`OFFERED_AI_USES`), and saving must go on.
    else if (!days && value < base.maxOutputTokens && draft[key] !== stored[key])
      errors[key] = "output";
  }
  if (Object.keys(errors).length > 0) return { errors };
  const settings = {
    ...base,
    enabled: draft.enabled,
    documentDraftsEnabled: draft.documentDraftsEnabled,
    processDraftsEnabled: draft.processDraftsEnabled,
    model: draft.model,
    interviewTokenLimit: Number(draft.interviewTokenLimit),
    monthlyTokenLimit: Number(draft.monthlyTokenLimit),
    reportTokenLimit: Number(draft.reportTokenLimit),
    reportMonthlyTokenLimit: Number(draft.reportMonthlyTokenLimit),
    draftTokenLimit: Number(draft.draftTokenLimit),
    draftMonthlyTokenLimit: Number(draft.draftMonthlyTokenLimit),
    retention: {
      ...base.retention,
      invitationExpiryDays: Number(draft.invitationExpiryDays),
      closedProposalTranscriptDays: Number(draft.closedProposalTranscriptDays),
    },
  };
  return { settings: AiSettings.parse(settings) };
}
