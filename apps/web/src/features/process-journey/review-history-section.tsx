/**
 * „Statusverlauf“ on the process page (#402): every change of the process's review status on the
 * ref's history, newest first (`processReviewHistory`): when, who, old → new, the channel, and the
 * commit linked to its landscape as the audit log links commits. Changes the audit log recorded
 * name the person who made them; a plain git push or an editor save comes from the git history
 * with the commit's author. For everyone who reads the process.
 */
import { ROUTES } from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { callApi, isClientError } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { formatDateTime } from "../account/api-tokens";
import { reviewStatusText } from "./review-status";
import { reviewHistoryKey } from "./review-status-chip";

export function reviewHistoryQuery(ref: string, process: ProcessKey) {
  return {
    queryKey: reviewHistoryKey(ref, process),
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(ROUTES.processReviewHistory, { params: { ref, key: process }, signal }),
    retry: (count: number, error: unknown) => !isClientError(error) && count < 2,
  };
}

export function ReviewHistorySection(props: {
  readonly currentRef: string;
  readonly process: ProcessKey;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const history = useQuery(reviewHistoryQuery(props.currentRef, props.process));
  const entries = history.data?.entries;
  return (
    <section aria-labelledby="review-history-title" data-review-history="">
      <h2 id="review-history-title" className="mb-2 font-semibold">
        {t("explore.reviewStatus.history.title")}
      </h2>
      {history.isPending ? (
        <p className="m-0 text-sm text-text-3">{t("explore.reviewStatus.history.loading")}</p>
      ) : history.error !== null ? (
        <p className="m-0 text-sm text-text-3">{t("explore.reviewStatus.history.error")}</p>
      ) : entries === undefined || entries.length === 0 ? (
        <p className="m-0 text-sm text-text-3">
          {/* A cut history never claims the status was never changed (#424). */}
          {t(
            history.data?.complete === false
              ? "explore.reviewStatus.history.emptyCut"
              : "explore.reviewStatus.history.empty",
          )}
        </p>
      ) : (
        <>
          <ol className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
            {entries.map((entry) => (
              <li
                key={`${entry.commit}-${entry.old}-${entry.new}`}
                className="flex flex-wrap items-baseline gap-x-2 text-text-2"
              >
                <span className="text-text-3 tabular-nums">{formatDateTime(locale, entry.at)}</span>
                <span className="text-text">
                  {entry.person ?? t("explore.reviewStatus.history.unknownPerson")}
                </span>
                <span>
                  {t("explore.reviewStatus.history.change", {
                    old: reviewStatusText(t, entry.old),
                    new: reviewStatusText(t, entry.new),
                  })}
                </span>
                {entry.channel !== null && (
                  <span className="text-text-3">
                    {t(`explore.reviewStatus.history.channel.${entry.channel}`)}
                  </span>
                )}
                <Link
                  to="/r/$ref/landscape"
                  params={{ ref: entry.commit }}
                  className="font-mono text-xs"
                  title={entry.commit}
                >
                  {shortCommit(entry.commit)}
                </Link>
              </li>
            ))}
          </ol>
          {history.data?.complete === false && (
            <p className="mt-1.5 mb-0 text-text-3 text-xs">
              {t("explore.reviewStatus.history.more")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
