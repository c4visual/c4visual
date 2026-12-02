import { AiSettings, type AiSettings as Settings } from "@c4visual/api-contract";

export const EDITABLE_NUMBERS = [
  "interviewTokenLimit",
  "monthlyTokenLimit",
  "invitationExpiryDays",
  "closedProposalTranscriptDays",
] as const;
export type NumberField = (typeof EDITABLE_NUMBERS)[number];
export type SettingsDraft = { enabled: boolean; model: string } & Record<NumberField, string>;
export type FieldErrors = Partial<
  Record<keyof SettingsDraft, "model" | "tokens" | "days" | "output">
>;
export function settingsDraft(settings: Settings): SettingsDraft {
  return {
    enabled: settings.enabled,
    model: settings.model,
    interviewTokenLimit: String(settings.interviewTokenLimit),
    monthlyTokenLimit: String(settings.monthlyTokenLimit),
    invitationExpiryDays: String(settings.retention.invitationExpiryDays),
    closedProposalTranscriptDays: String(settings.retention.closedProposalTranscriptDays),
  };
}
/** Full replacement preserves server-owned policy fields absent from the approved form. */
export function settingsRequest(
  base: Settings,
  draft: SettingsDraft,
): { settings: Settings; errors?: never } | { errors: FieldErrors; settings?: never } {
  const errors: FieldErrors = {};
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
    else if (!days && value < base.maxOutputTokens) errors[key] = "output";
  }
  if (Object.keys(errors).length > 0) return { errors };
  const settings = {
    ...base,
    enabled: draft.enabled,
    model: draft.model,
    interviewTokenLimit: Number(draft.interviewTokenLimit),
    monthlyTokenLimit: Number(draft.monthlyTokenLimit),
    retention: {
      ...base.retention,
      invitationExpiryDays: Number(draft.invitationExpiryDays),
      closedProposalTranscriptDays: Number(draft.closedProposalTranscriptDays),
    },
  };
  return { settings: AiSettings.parse(settings) };
}
