import type { InterviewBriefingAuthor, InterviewBriefingVersion } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { ChangedNote } from "../../components/changed-note";
import { useLocale } from "../../i18n/use-locale";
import { formatDateTime } from "../account/api-tokens";

export function useAuthorText() {
  const { t } = useTranslation();
  return (author: InterviewBriefingAuthor) =>
    author.deleted
      ? t("admin.audit.deletedUser")
      : (author.displayName ?? author.id ?? t("admin.aiSettings.briefing.unknownAuthor"));
}

export interface ReplacedVersion {
  readonly of: InterviewBriefingVersion | null;
  /** The server refused, since another version than the one that was named is current: `of` names it now, or it could not be loaded. */
  readonly since?: object | "unread";
}

/** What restoring or resetting the briefing replaces, by whom and since when, and what is lost with it (#1047). */
export function ReplacedNote(
  props: ReplacedVersion & {
    readonly title: "notReset" | "notRestored";
    /** Something in the form is not saved. */
    readonly hasUnsaved: boolean;
  },
) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const authorText = useAuthorText();
  const { of, since } = props;
  const unsaved = props.hasUnsaved && t("admin.aiSettings.briefing.unsavedLost");
  if (since === "unread")
    return (
      <ChangedNote isInPage title={t(`admin.aiSettings.briefing.${props.title}`)} refusal={since}>
        <p className="m-0">{t("admin.aiSettings.briefing.replacedUnread")}</p>
      </ChangedNote>
    );
  const named = of !== null && {
    ...{ version: of.version, author: authorText(of.author) },
    at: formatDateTime(locale, of.at),
  };
  if (since === undefined)
    return (
      <>
        {named && <p className="m-0">{t("admin.aiSettings.briefing.replaces", named)}</p>}
        {unsaved && <p className="m-0">{unsaved}</p>}
      </>
    );
  return (
    <>
      <ChangedNote isInPage title={t(`admin.aiSettings.briefing.${props.title}`)} refusal={since}>
        {named && <p className="m-0">{t("admin.aiSettings.briefing.replacesNewer", named)}</p>}
      </ChangedNote>
      {unsaved && <p className="m-0">{unsaved}</p>}
    </>
  );
}
