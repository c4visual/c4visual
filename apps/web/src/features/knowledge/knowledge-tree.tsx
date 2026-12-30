/**
 * The pages of a knowledge source as a tree (#666), loaded by level and in parts: a wiki may have all its thousands of pages on one. Nested lists
 * with a button that opens a level, as the catalog tree. The way down to the page that is read is open; when that page is not among those
 * loaded of its level, it stands below them on its own.
 */
import type { KnowledgeTreePage } from "@c4visual/api-contract";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { Chip } from "../views/ui/panel";
import { type KnowledgeReading, knowledgeLevelQuery } from "./knowledge-data";

/** A page on the way from the top to the one that is read. */
export interface PageOnTheWay {
  readonly key: string;
  readonly title: string;
  /** Whether pages stand below it. */
  readonly children: number;
}

interface Tree {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  /** The language the source is written in. */
  readonly lang: string | undefined;
  /** From the top down to the page that is read, itself included; empty without one. */
  readonly way: readonly PageOnTheWay[];
  readonly open: ReadonlySet<string>;
  readonly toggle: (key: string) => void;
}

export function KnowledgeTree(props: Omit<Tree, "open" | "toggle">) {
  const { way } = props;
  const current = way.at(-1)?.key;
  const keys = way.map(({ key }) => key);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(keys));
  // Another page opens the way to it, and what stands below it.
  const [openedFor, setOpenedFor] = useState(current);
  if (current !== openedFor) {
    setOpenedFor(current);
    setOpen((before) => new Set([...before, ...keys]));
  }
  // A single page at the top is the file itself: closed, it would be one line that nobody takes for a table of contents.
  const top = useInfiniteQuery(knowledgeLevelQuery(props.reading, undefined)).data?.pages;
  const only =
    top?.length === 1 && top[0]?.next === null && top[0].pages.length === 1
      ? top[0].pages[0]?.key
      : undefined;
  const [unfolded, setUnfolded] = useState<string>();
  if (only !== undefined && only !== unfolded) {
    setUnfolded(only);
    setOpen((before) => new Set([...before, only]));
  }
  const toggle = (key: string) =>
    setOpen((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return <Level tree={{ ...props, open, toggle }} parent={undefined} depth={0} />;
}

function Level(props: {
  readonly tree: Tree;
  readonly parent: string | undefined;
  readonly depth: number;
  readonly id?: string;
}) {
  const { t } = useTranslation();
  const { tree, parent, depth, id } = props;
  const level = useInfiniteQuery(knowledgeLevelQuery(tree.reading, parent));
  const pages = level.data?.pages.flatMap((part) => part.pages) ?? [];
  if (level.data === undefined)
    return (
      <div id={id} className="px-1.5 py-1 text-text-muted">
        {level.isError ? (
          <div role="alert" className="flex flex-col items-start gap-2">
            {t("knowledge.page.tree.error")}
            <Button className="min-h-9" onClick={() => void level.refetch()}>
              {t("knowledge.page.retry")}
            </Button>
          </div>
        ) : (
          t("knowledge.page.tree.loading")
        )}
      </div>
    );
  const onTheWay = tree.way[depth];
  const belongsHere = depth === 0 || tree.way[depth - 1]?.key === parent;
  const apart =
    belongsHere && onTheWay !== undefined && !pages.some(({ key }) => key === onTheWay.key)
      ? onTheWay
      : undefined;
  return (
    <ul
      id={id}
      className={cn("m-0 list-none p-0", depth > 0 && "ml-3 border-border border-l pl-1")}
    >
      {pages.map((page) => (
        <Entry key={page.key} tree={tree} page={page} depth={depth} />
      ))}
      {level.hasNextPage && (
        <li className="py-1 pl-6">
          <Button
            className="min-h-9"
            aria-disabled={level.isFetchingNextPage}
            onClick={() => !level.isFetchingNextPage && void level.fetchNextPage()}
          >
            {t(
              level.isFetchingNextPage ? "knowledge.page.tree.loading" : "knowledge.page.tree.more",
            )}
          </Button>
          {level.isFetchNextPageError && (
            <p role="alert" className="m-0 mt-1 text-text-muted">
              {t("knowledge.page.tree.error")}
            </p>
          )}
        </li>
      )}
      {apart !== undefined && (
        <Entry key={`apart ${apart.key}`} tree={tree} page={apart} depth={depth} />
      )}
    </ul>
  );
}

function Entry(props: {
  readonly tree: Tree;
  readonly page: KnowledgeTreePage;
  readonly depth: number;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { tree, page, depth } = props;
  const link = useRef<HTMLAnchorElement>(null);
  const insideText = ({ added, changed }: NonNullable<KnowledgeTreePage["inside"]>) => {
    const number = new Intl.NumberFormat(locale);
    const what = added === 0 ? "changed" : changed === 0 ? "added" : "both";
    return t(`knowledge.state.changes.inside.${what}`, {
      ...{ added: number.format(added), changed: number.format(changed) },
    });
  };
  const isCurrent = tree.way.at(-1)?.key === page.key;
  const isOpen = page.children > 0 && tree.open.has(page.key);
  // The tree scrolls by itself, so the page that is read has to come into view there; never with `scrollIntoView`, which moves the window too.
  useEffect(() => {
    const box = link.current?.closest("[data-knowledge-tree]");
    if (!isCurrent || !box || !link.current) return;
    const here = link.current.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    if (here.top < frame.top || here.bottom > frame.bottom)
      box.scrollTop += here.top - frame.top - (frame.height - here.height) / 2;
  }, [isCurrent]);
  return (
    <li>
      <div className="flex items-start">
        {page.children > 0 ? (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={isOpen ? id : undefined}
            aria-label={t("knowledge.page.tree.below", { title: page.title })}
            onClick={() => tree.toggle(page.key)}
            className="flex min-h-7 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-2 hover:bg-surface-subtle"
          >
            <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
          </button>
        ) : (
          <span className="w-6 shrink-0" />
        )}
        <Link
          ref={link}
          to="/r/$ref/e/knowledge/$source/$page"
          params={{ ref: tree.currentRef, source: tree.reading.source, page: page.key }}
          search={tree.reading.prepared ? { prepared: true } : {}}
          aria-current={isCurrent ? "page" : undefined}
          lang={tree.lang}
          className={cn(
            "min-w-0 flex-1 rounded-lg px-1.5 py-1 no-underline [overflow-wrap:anywhere]",
            isCurrent
              ? "bg-accent-tint font-semibold text-accent hover:text-accent"
              : "text-text-2 hover:bg-surface-subtle hover:text-text",
          )}
        >
          {page.title}
          {page.change !== undefined && (
            <>
              {" "}
              <span lang={locale}>
                <Chip className="whitespace-nowrap px-1.5 py-0 font-normal">
                  {t(`knowledge.state.changes.mark.${page.change}`)}
                </Chip>
              </span>
            </>
          )}
          {page.inside !== undefined && (
            <>
              {" "}
              <span lang={locale} data-knowledge-inside="">
                {/* As a whole below a long name; only a very narrow column breaks it. */}
                <Chip className="inline-block max-w-full px-1.5 py-0 font-normal">
                  {insideText(page.inside)}
                </Chip>
              </span>
            </>
          )}
        </Link>
      </div>
      {isOpen && <Level tree={tree} parent={page.key} depth={depth + 1} id={id} />}
    </li>
  );
}
