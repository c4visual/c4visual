import type { ProposalOrigin } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { fullTime, relativeTime } from "../../lib/relative-time";
import { useAudience } from "../../preferences/audience-provider";
import { changeSummaryText, type ProposalLine } from "./proposal-line";
import { userName } from "./proposal-text";

/**
 * The text of a row's second line (`ProposalLine`), without its time; `null` for `none`.
 * `viewerId` turns the viewer's own withdraw into "von Ihnen zurückgezogen"; `model` (the page's
 * ref) names the elements of a change summary.
 */
interface ProposalLineTextProps {
  readonly line: ProposalLine;
  readonly viewerId?: string | undefined;
  readonly model?: CompanyModel | undefined;
  /** Hide only a change description identical to the visible, unredacted title. */
  readonly title?: string | undefined;
  readonly origin?: ProposalOrigin;
}

export function ProposalLineText(props: ProposalLineTextProps) {
  return useProposalLineText(props);
}

/** Also lets a row omit the separator before its time when there is no distinct text. */
export function useProposalLineText(props: ProposalLineTextProps): string | null {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { locale } = useLocale();
  const { line } = props;
  switch (line.kind) {
    case "changesRequested":
      return line.by === undefined
        ? t("proposals.line.changesRequested")
        : t("proposals.line.changesRequestedBy", { name: userName(line.by) });
    case "merged":
      return t("proposals.line.merged", { target: line.target });
    case "declined":
      return line.redacted
        ? t("proposals.line.declinedRedacted")
        : t("proposals.line.declined", { reason: line.reason });
    case "withdrawn":
      return line.by.id === props.viewerId
        ? t("proposals.line.withdrawnByYou")
        : t("proposals.line.withdrawnBy", { name: userName(line.by) });
    case "changes": {
      // By name in every mode, as the Review design's rows read; the keys are on the review page.
      const text = changeSummaryText(
        line.summary,
        {
          t,
          locale,
          audience: audience === "expert" ? "keyuser" : audience,
          ...(props.model === undefined ? {} : { model: props.model }),
        },
        { interview: props.origin === "interview" },
      );
      return text === props.title ? null : text;
    }
    case "none":
      return null;
  }
}

/** "vor 2 Std.", "heute 09:12", …; the full date as `title`. */
export function When({ at }: { readonly at: string }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const date = new Date(at);
  const relative = relativeTime(date, new Date(), locale);
  return (
    <time dateTime={at} title={fullTime(date, locale)}>
      {relative.key === "date" ? relative.date : t(relative.key, relative)}
    </time>
  );
}
