import type { AiSettings } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { ChangedNote, Changes } from "../../components/changed-note";
import { flatSettings, type SettingName } from "./ai-settings";

const DAYS = "closedProposalTranscriptDays";

/** What another admin has changed since, after a save that was refused for it (#1047). Of the days it says what follows from them: a lower number deletes for good, a higher one keeps longer. */
export function AiSettingsChanged(props: {
  readonly before: AiSettings;
  readonly now: AiSettings;
  readonly changed: readonly SettingName[];
  readonly isPartly: boolean;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const [before, now] = [flatSettings(props.before), flatSettings(props.now)];
  const said = (value: string | number | boolean) =>
    typeof value === "boolean"
      ? t(`admin.aiSettings.enabledState.${value ? "on" : "off"}`)
      : typeof value === "number"
        ? number.format(value)
        : value;
  const nameOf = (name: SettingName) =>
    name === "enabled"
      ? t("admin.aiSettings.title")
      : name === "documentDraftsEnabled" || name === "processDraftsEnabled"
        ? t(`admin.aiSettings.uses.${name}.label`)
        : t(`admin.aiSettings.fields.${name}`);
  return (
    <ChangedNote
      isInPage
      title={t(props.isPartly ? "knowledge.since.notSaved" : "admin.aiSettings.since.title")}
      refusal={props.now}
    >
      <Changes
        all={props.changed.map((name) => ({
          ...{ what: nameOf(name), before: said(before[name]), now: said(now[name]) },
        }))}
      >
        {props.changed.includes(DAYS) && (
          <span className="mb-1.5 block">
            {t(
              `admin.aiSettings.since.${now[DAYS] < before[DAYS] ? "deletedSooner" : "keptLonger"}`,
              { count: now[DAYS], before: number.format(before[DAYS]) },
            )}
          </span>
        )}
        {t("knowledge.since.saveAgain")}
      </Changes>
    </ChangedNote>
  );
}
