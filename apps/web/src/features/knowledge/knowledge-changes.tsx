/**
 * Which pages a prepared state changes (#805): the numbers of its report open the list of the pages behind them, on the card of the source. New and changed
 * pages lead into the prepared state, those that fall away into the one in use, where they still are.
 */
import type { KnowledgeChange } from "@c4visual/api-contract";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { LINK_LOOK } from "../documents/document-look";
import { knowledgeChangesQuery } from "./knowledge-data";

interface Of {
  readonly currentRef: string;
  readonly source: string;
  /** The state as it was looked at: another one has other pages. */
  readonly seen: string;
  /** The language the source is written in. */
  readonly lang: string | undefined;
}

/** „13 Seiten: 1 neu, 3 geändert, 1 weggefallen.“, each number a way to its pages. */
export function ChangeNumbers(props: {
  readonly of: Of;
  readonly pages: number;
  readonly counts: Readonly<Record<KnowledgeChange, number>>;
  /** Whether there is a state in use: without one all pages are new. */
  readonly isCompared: boolean;
  /** What else the report says, behind the numbers. */
  readonly children: ReactNode;
}) {
  const { locale } = useLocale();
  const { of, pages, counts, isCompared } = props;
  const [shown, setShown] = useState<KnowledgeChange>();
  const id = useId();
  const number = new Intl.NumberFormat(locale);
  const part = (what: KnowledgeChange) =>
    isCompared && counts[what] > 0 ? (
      <button
        type="button"
        aria-expanded={shown === what}
        aria-controls={shown === what ? id : undefined}
        onClick={() => setShown(shown === what ? undefined : what)}
        className={cn(LINK_LOOK, "cursor-pointer py-1 font-semibold")}
      />
    ) : (
      <span />
    );
  return (
    <>
      <p className="m-0 mt-1">
        <Trans
          i18nKey="knowledge.state.report"
          count={pages}
          values={{
            pages: number.format(pages),
            added: number.format(counts.added),
            changed: number.format(counts.changed),
            gone: number.format(counts.gone),
          }}
          components={{ added: part("added"), changed: part("changed"), gone: part("gone") }}
        />
        {props.children}
      </p>
      {shown !== undefined && counts[shown] > 0 && (
        <ChangedPages key={shown} id={id} of={of} what={shown} />
      )}
    </>
  );
}

function ChangedPages(props: {
  readonly id: string;
  readonly of: Of;
  readonly what: KnowledgeChange;
}) {
  const { t } = useTranslation();
  const { id, of, what } = props;
  const list = useInfiniteQuery(knowledgeChangesQuery(of.source, of.seen, what));
  const pages = list.data?.pages.flatMap((part) => part.pages) ?? [];
  return (
    <section
      id={id}
      aria-label={t(`knowledge.state.changes.${what}`)}
      className="mt-2 rounded-lg border border-border bg-surface px-3 py-2"
    >
      <p className="m-0 font-semibold">{t(`knowledge.state.changes.${what}`)}</p>
      {what !== "added" && (
        <p className="m-0 mt-0.5 text-text-2">{t(`knowledge.state.changes.${what}Text`)}</p>
      )}
      {pages.length > 0 && (
        <ul className="m-0 mt-1 max-h-60 list-disc overflow-y-auto pl-5">
          {pages.map(({ key, title, above }) => (
            <li key={key} className="py-0.5 [overflow-wrap:anywhere]">
              <Link
                to="/r/$ref/e/knowledge/$source/$page"
                params={{ ref: of.currentRef, source: of.source, page: key }}
                search={what === "gone" ? {} : { prepared: true }}
                lang={of.lang}
                className={LINK_LOOK}
              >
                {title}
              </Link>
              {above !== null && (
                <span className="text-text-muted">
                  {" "}
                  <Trans
                    i18nKey="knowledge.state.changes.below"
                    values={{ title: above }}
                    components={{ foreign: <span lang={of.lang} /> }}
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.isPending ? (
        <p role="status" className="m-0 mt-1 text-text-muted">
          {t("knowledge.page.tree.loading")}
        </p>
      ) : list.isError || pages.length === 0 ? (
        <div role="alert" className="mt-1 flex flex-col items-start gap-2">
          {t("knowledge.page.tree.error")}
          <Button
            className="min-h-9"
            onClick={() => void (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())}
          >
            {t("knowledge.page.retry")}
          </Button>
        </div>
      ) : (
        list.hasNextPage && (
          // It stays while it loads, or the focus would be gone with each part.
          <Button
            className="mt-1 min-h-9"
            aria-disabled={list.isFetchingNextPage}
            onClick={() => !list.isFetchingNextPage && void list.fetchNextPage()}
          >
            {t(
              list.isFetchingNextPage ? "knowledge.page.tree.loading" : "knowledge.page.tree.more",
            )}
          </Button>
        )
      )}
    </section>
  );
}
