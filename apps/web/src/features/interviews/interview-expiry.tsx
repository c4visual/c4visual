import type { InterviewInvitation } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { formatLongDate } from "../account/api-tokens";
import { interviewExpiry } from "./invitations";

/** The expiry cell's content, shared by the invitation table and My Interviews. */
export function InterviewExpiryText({ row }: { readonly row: InterviewInvitation }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const expiry = interviewExpiry(row);
  if (expiry === "notApplicable") return t("interview.invitations.notApplicable");
  if (expiry === "installationPolicy") return t("interview.invitations.perInstallationPolicy");
  return <time dateTime={row.expiresAt}>{formatLongDate(locale, row.expiresAt)}</time>;
}
