/**
 * A changed page of a prepared state against the one in use (#936): the switch above its text, and behind it the comparison documents have (`text-difference-view.tsx`). Whatever made
 * the page „Geändert“ is said: its words and pictures, its title, where its links lead, what is missing in it, or that nothing of it can be seen here.
 */
import type { KnowledgePage, KnowledgePageInUse } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { LINK_LOOK } from "../documents/document-look";
import { blocksOf, type PageLink, useMarkdownTrees } from "../documents/document-markdown";
import { TreeDifference } from "../documents/text-difference-view";
import { formatIsoDate } from "../portfolio/portfolio";
import { Segmented } from "../views/ui/panel";
import { knowledgePageInUseQuery, knowledgePageQuery } from "./knowledge-data";
import { lostText } from "./lost";
import { comparable, whatDiffers } from "./page-difference";

interface Compared {
  readonly currentRef: string;
  readonly source: string;
  readonly page: KnowledgePage;
  /** The language the source is written in. */
  readonly lang: string | undefined;
}

/** The text of a page of a prepared state (`children`), and what is different when there is something to compare it with. */
export function PreparedText(props: Compared & { readonly children: ReactNode }) {
  const { t } = useTranslation();
  const [view, setView] = useState<"new" | "changes">("new");
  /** The legend of the marks stands beside the switch, and only while there are marks: the comparison puts it there. */
  const [legendIn, setLegendIn] = useState<HTMLElement | null>(null);
  const { children, ...compared } = props;
  const { data: inUse } = useQuery(knowledgePageInUseQuery(props.source, props.page.key));
  if (inUse === undefined || inUse.before === null) return children;
  return (
    <>
      <div
        className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden"
        data-knowledge-comparison={view}
      >
        <Segmented
          label={t("knowledge.page.difference.view")}
          options={[
            { value: "new", label: t("knowledge.page.difference.new") },
            { value: "changes", label: t("knowledge.page.difference.changes") },
          ]}
          value={view}
          onChange={setView}
        />
        <span ref={setLegendIn} className="empty:hidden" />
      </div>
      {view === "new" ? (
        children
      ) : (
        <Comparison {...compared} before={inUse.before} links={inUse.links} legendIn={legendIn} />
      )}
    </>
  );
}

interface Comparing extends Compared {
  readonly links: KnowledgePageInUse["links"];
  readonly legendIn: HTMLElement | null;
}

function Comparison(props: Comparing & { readonly before: string }) {
  const { t } = useTranslation();
  const reading = { source: props.source, prepared: false };
  const { data, isError, isFetching, refetch } = useQuery(
    knowledgePageQuery(reading, props.before),
  );
  if (data !== undefined) return <Difference {...props} old={data} />;
  if (!isError)
    return (
      <p role="status" className="m-0 text-sm text-text-muted">
        {t("documents.text.loading")}
      </p>
    );
  return (
    <div role="alert" className="flex flex-col items-start gap-2 text-sm">
      {t("knowledge.page.difference.error")}
      <Button className="min-h-9" disabled={isFetching} onClick={() => void refetch()}>
        {t("knowledge.page.retry")}
      </Button>
    </div>
  );
}

function Difference(props: Comparing & { readonly old: KnowledgePage }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, source, page, old, links, lang } = props;
  const [oldTree, newTree] = useMarkdownTrees(old.text, page.text, true);
  const [before, after] = useMemo(() => {
    const [former, present] = [blocksOf(oldTree), blocksOf(newTree)];
    return [
      former === undefined ? oldTree : comparable(former, old.links),
      present === undefined ? newTree : comparable(present, links),
    ];
  }, [oldTree, newTree, old.links, links]);
  const differs = useMemo(() => {
    const [former, present] = [blocksOf(before), blocksOf(after)];
    return former === undefined || present === undefined ? undefined : whatDiffers(former, present);
  }, [before, after]);
  const PageLinkHere = useCallback<PageLink>(
    ({ page: key, children }) => {
      // Both sides name addresses by now. A page the new state has opens there, one that is gone where it still is.
      const place = links.find((link) => link.key === key)?.page;
      const to = page.links.find((link) => link.page === place)?.key;
      return (
        <Link
          to="/r/$ref/e/knowledge/$source/$page"
          params={{ ref: currentRef, source, page: to ?? key }}
          search={to === undefined ? {} : { prepared: true }}
          className={LINK_LOOK}
        >
          {children}
        </Link>
      );
    },
    [links, page.links, currentRef, source],
  );
  if (old.unread !== null || page.unread !== null)
    return <p className="m-0 text-sm">{t("knowledge.page.difference.unread")}</p>;

  const none = (what: string) =>
    t(what === "lost" ? "knowledge.page.difference.nothing" : "knowledge.page.difference.none");
  const facts = [
    ["lost", lostText(t, locale, old.lost), lostText(t, locale, page.lost)],
    ["version", old.version ?? "", page.version ?? ""],
    [
      "date",
      old.date === null ? "" : formatIsoDate(old.date, locale),
      page.date === null ? "" : formatIsoDate(page.date, locale),
    ],
  ] as const;
  const others = facts.filter(([, was, is]) => was !== is);
  const hasOtherTitle = old.title !== page.title;
  return (
    <>
      <div className="mb-4 space-y-1 text-sm empty:hidden" data-knowledge-differs={differs}>
        {hasOtherTitle && (
          <p className="m-0">
            <Trans
              i18nKey="knowledge.page.difference.title"
              values={{ before: old.title, after: page.title }}
              components={{ foreign: <span lang={lang} /> }}
              // A title from outside may have a „<“ in it.
              tOptions={{ interpolation: { escapeValue: true } }}
              shouldUnescape
            />
          </p>
        )}
        {differs === "links" && <p className="m-0">{t("knowledge.page.difference.links")}</p>}
        {differs === "nothing" && (
          <p className="m-0">
            {t(
              hasOtherTitle || others.length > 0
                ? "knowledge.page.difference.sameText"
                : "knowledge.page.difference.unseen",
            )}
          </p>
        )}
        {others.map(([what, was, is]) => (
          <p key={what} className="m-0">
            {t(`knowledge.page.difference.${what}`, {
              ...{ before: was || none(what), after: is || none(what) },
            })}
          </p>
        ))}
      </div>
      {differs !== "nothing" && (
        <TreeDifference
          before={{
            ...{ title: t("knowledge.page.difference.before"), text: old.text, tree: before },
            pictures: old.pictures,
          }}
          after={{
            ...{ title: t("knowledge.page.difference.new"), text: page.text, tree: after },
            pictures: page.pictures,
          }}
          headingLevel={2}
          sidesWhenApart
          legendIn={props.legendIn}
          PageLink={PageLinkHere}
          lang={lang}
        />
      )}
    </>
  );
}
