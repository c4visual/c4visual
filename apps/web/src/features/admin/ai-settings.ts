import {
  AI_SWITCHES,
  AiSettings,
  type AiSwitch,
  type AiUseSwitch,
  changedValues,
  type AiSettings as Settings,
  type UpdateAiSettingsRequest,
} from "@c4visual/api-contract";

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
export type Touched = ReadonlySet<keyof SettingsDraft>;

/** These settings, with the values of the form for what is named. */
function withValues(settings: Settings, draft: SettingsDraft, names: Touched): Settings {
  const values = { ...settings, retention: { ...settings.retention } };
  for (const name of names) {
    if (name === "model") values.model = draft.model;
    else if (name === "invitationExpiryDays" || name === "closedProposalTranscriptDays")
      values.retention[name] = Number(draft[name]);
    else if (
      name === "enabled" ||
      name === "documentDraftsEnabled" ||
      name === "processDraftsEnabled"
    )
      values[name] = draft[name];
    else values[name] = Number(draft[name]);
  }
  return values;
}

/** The form: what stands in it, what the admin has clicked or typed of it, and the settings they saw when they did (#1047). */
export interface SettingsState {
  readonly draft: SettingsDraft;
  readonly touched: Touched;
  readonly seen: Settings;
}

export const settingsForm = (settings: Settings): SettingsState => ({
  ...{ draft: settingsDraft(settings), touched: new Set(), seen: settings },
});

/**
 * The form once other settings are stored (a reload, another admin's save): what nobody touched shows them. What was touched stays, and with it what was seen of it then: so the server can
 * tell that somebody else has changed the same.
 */
export function rebasedForm({ draft, touched, seen }: SettingsState, now: Settings): SettingsState {
  const kept = Object.fromEntries([...touched].map((name) => [name, draft[name]]));
  return {
    draft: { ...settingsDraft(now), ...kept },
    touched,
    seen: withValues(now, settingsDraft(seen), touched),
  };
}

/** The switches the admin has turned off here. */
export const switchedOff = ({ draft, touched, seen }: SettingsState): AiSwitch[] =>
  AI_SWITCHES.filter((name) => touched.has(name) && !draft[name] && seen[name]);

/** Turns these off and leaves all the rest as it is stored: nothing in it can be refused. */
export const offRequest = (
  stored: Settings,
  names: readonly AiSwitch[],
): UpdateAiSettingsRequest => ({
  ...stored,
  ...Object.fromEntries(names.map((name) => [name, false])),
  seen: stored,
});

/** One value by its name, the days as well. */
export const flatSettings = ({ retention, ...values }: Settings) => ({ ...values, ...retention });
export type SettingName = keyof ReturnType<typeof flatSettings>;

/** What somebody else has changed since the admin saw it, but for what holds just as it stands in the form. */
export function settingsChanged(
  { draft, touched, seen }: SettingsState,
  now: Settings,
): SettingName[] {
  const mine = flatSettings(withValues(now, draft, touched));
  const holds = flatSettings(now);
  return changedValues(flatSettings(seen), holds).filter(
    (name) => !touched.has(name as keyof SettingsDraft) || mine[name] !== holds[name],
  );
}

/** Whether something that was typed or clicked is not what is stored now: it stood as it was seen, so the server kept what somebody else has changed. */
export function isPassedOver({ draft, touched }: SettingsState, now: Settings): boolean {
  const [mine, holds] = [flatSettings(withValues(now, draft, touched)), flatSettings(now)];
  return [...touched].some((name) => mine[name] !== holds[name]);
}

/** What the form says against what was seen; or its errors. What the form does not show stays as it is stored. */
export function settingsRequest(
  base: Settings,
  { draft, touched, seen }: SettingsState,
):
  | { settings: UpdateAiSettingsRequest; errors?: never }
  | { errors: FieldErrors; settings?: never } {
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
  return { settings: { ...AiSettings.parse(withValues(base, draft, touched)), seen } };
}
