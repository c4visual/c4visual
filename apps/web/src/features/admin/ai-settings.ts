import {
  AI_SWITCHES,
  AiSettings,
  type AiSwitch,
  type AiUseSwitch,
  changedValues,
  InterviewRetention,
  type AiSettings as Settings,
  type UpdateAiSettingsRequest,
} from "@c4visual/api-contract";
import { knownSince, type LostSave } from "../../lib/changed-meanwhile";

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
  /** The save before, when nobody knows yet whether it came in. */
  readonly lost?: LostSave<FlatSettings> | undefined;
  /** When the settings of the page had been loaded then: anything loaded later settles it. */
  readonly lostAt?: number | undefined;
}

/** The form once it is known what is stored after a save whose end was open. */
export const settledForm = (form: SettingsState, now: Settings): SettingsState => ({
  ...form,
  seen: settingsOf(knownSince(flatSettings(form.seen), form.lost, flatSettings(now))),
  lost: undefined,
});

export const settingsForm = (settings: Settings): SettingsState => ({
  ...{ draft: settingsDraft(settings), touched: new Set(), seen: settings },
});

/**
 * The form once other settings are stored (a reload, another admin's save): what nobody touched shows them. What was touched stays, and with it what was seen of it then: so the server can
 * tell that somebody else has changed the same.
 */
export function rebasedForm(
  { draft, touched, seen, lost, lostAt }: SettingsState,
  now: Settings,
  /** The model this admin has just chosen beside the form: they know of it. */
  ownModel?: string,
): SettingsState {
  const kept = Object.fromEntries([...touched].map((name) => [name, draft[name]]));
  const known = withValues(now, settingsDraft(seen), touched);
  return {
    draft: { ...settingsDraft(now), ...kept },
    ...{ touched, lost, lostAt },
    seen: now.model === ownModel ? { ...known, model: now.model } : known,
  };
}

const isSwitch = (name: keyof SettingsDraft): name is AiSwitch =>
  AI_SWITCHES.some((one) => one === name);

/**
 * The form after a click or a letter. **The last word counts, and a „no“ is said by the click,** not by the difference to what the page believes: somebody may have turned it on since, or
 * a save of one's own whose answer got lost. A „yes“ that only takes back one's own „no“ is no change, so that it does not turn on again what another admin has turned off; when the page knows of
 * theirs, the save names it (`isPassedOver`). But it is one when that „no“ was sent and nobody knows whether it came in. Of the other fields what was seen stays that of the first letter: a reload in between is not noticed by whoever is typing.
 */
export function editedForm<K extends keyof SettingsDraft>(
  { draft, touched, seen, lost, lostAt }: SettingsState,
  stored: Settings,
  name: K,
  value: SettingsDraft[K],
): SettingsState {
  const names = new Set([...touched, name]);
  const next = { draft: { ...draft, [name]: value }, touched: names, seen, lost, lostAt };
  if (!isSwitch(name)) return next;
  const before = touched.has(name) ? seen[name] : stored[name];
  const isOpen = lost !== undefined && lost.seen[name] !== lost.said[name];
  if (value === true && before && stored[name] && !isOpen) names.delete(name);
  return { ...next, seen: { ...seen, [name]: before } };
}

/** The switches the admin has turned off here. */
export const switchedOff = ({ draft, touched }: SettingsState): AiSwitch[] =>
  AI_SWITCHES.filter((name) => touched.has(name) && !draft[name]);

type SettingsRequest = UpdateAiSettingsRequest & { readonly seen: Settings };

/** Turns these off, whatever they are by now, and leaves all the rest as it is stored: nothing in it can be refused. */
export const offRequest = (stored: Settings, names: readonly AiSwitch[]): SettingsRequest => ({
  ...{ ...stored, ...Object.fromEntries(names.map((name) => [name, false])) },
  // Turned off is only what was on: said against that, it is written also when the page has heard since that it is off.
  seen: { ...stored, ...Object.fromEntries(names.map((name) => [name, true])) },
});

/** One value by its name, the days as well. */
export const flatSettings = ({ retention, ...values }: Settings) => ({ ...values, ...retention });
export type FlatSettings = ReturnType<typeof flatSettings>;
export type SettingName = keyof FlatSettings;

/** The settings {@link flatSettings} made flat. */
export function settingsOf(flat: FlatSettings): Settings {
  const isDay = (name: string) => Object.hasOwn(InterviewRetention.shape, name);
  const pick = (days: boolean) =>
    Object.fromEntries(Object.entries(flat).filter(([name]) => isDay(name) === days));
  return { ...pick(false), retention: pick(true) } as Settings;
}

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
): { settings: SettingsRequest; errors?: never } | { errors: FieldErrors; settings?: never } {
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
