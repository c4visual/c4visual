import { MessageCircleWarningIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { formatIsoDate } from "../portfolio/portfolio";
import { type ReportPlace, useOpenReports } from "./reports-data";

/**
 * „2 Hinweise offen, zuletzt am …“ (ADR-0052 §4): warns every reader at the place itself, never with a text of a report. Not printed: a
 * sheet on the wall would warn for years.
 */
export function OpenReportsLine(props: {
  readonly currentRef: string;
  readonly matches: (place: ReportPlace) => boolean;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const open = useOpenReports(props.currentRef, props.matches);
  if (open === undefined) return null;
  return (
    <p
      data-open-reports={open.count}
      className={cn(
        "m-0 flex items-start gap-2 rounded-md border border-warning-card-border bg-warning-card px-3 py-2 text-[13px] print:hidden",
        props.className,
      )}
    >
      <MessageCircleWarningIcon
        aria-hidden="true"
        className="mt-px size-4 flex-none text-warning-text"
        strokeWidth={1.8}
      />
      {t("readerReports.open", { count: open.count, date: formatIsoDate(open.latest, locale) })}
    </p>
  );
}
