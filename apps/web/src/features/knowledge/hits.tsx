/**
 * One hit of the search in the knowledge base (#666): what it is called, where it stands in words, how far to trust it, and the passage. Texts from outside are
 * content: drawn as text, and a link leads only to their page here.
 */
import {
  type KnowledgePageHit,
  type KnowledgeTableHit,
  knowledgeDateWords,
} from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { LINK_LOOK } from "../documents/document-look";
import { MarkedText } from "../documents/document-search";
import { formatIsoDate } from "../portfolio/portfolio";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { Chip } from "../views/ui/panel";
import { tableName } from "./dictionary-data";
import { KNOWLEDGE_ID } from "./knowledge-section-id";
import { useLifecycleText } from "./lifecycle";
import { placeText } from "./original";
import { elementName, type KnowledgeFound, type WordsOnlyState } from "./search-data";

/** „Muster-ERP · Lebenszyklus: Aktiv“, by the open version. */
function useElementWords(compiled: Compiled) {
  const text = useLifecycleText(compiled.model);
  return (key: ElementKey) => {
    const element = findElement(compiled.model, key);
    if (element === undefined) return undefined;
    const name = elementName(compiled, key);
    return text(element, name) ?? name;
  };
}

const ITEM = "min-w-0 text-sm";
const LINE = "block break-words text-[13px] text-text-muted";

/** On a hit only the search by meaning found and that is not near. It may be the right one all the same. */
export function LooseMark() {
  const { t } = useTranslation();
  return <span className={`${LINE} italic`}>{t("knowledge.search.loose")}</span>;
}

/**
 * A search that went by words although the install searches by meaning. The paragraph is there without a text, too: it is read out when it gets one, and the
 * keyboard stays in it when the button goes. The status of the page is another one, which says how much was found.
 */
export function WordsOnly(props: { readonly state: WordsOnlyState; readonly className?: string }) {
  const { t } = useTranslation();
  const place = useRef<HTMLParagraphElement>(null);
  const { why, isAsking, again } = props.state;
  return (
    <p
      ref={place}
      aria-live="polite"
      aria-atomic
      tabIndex={-1}
      data-words-only={why}
      className={cn(
        "m-0 text-[13px] text-text-muted empty:sr-only focus:outline-none",
        props.className,
      )}
    >
      {why !== undefined &&
        (isAsking
          ? t("knowledge.search.pending")
          : t(`knowledge.search.${why === "busy" ? "busy" : "later"}`))}
      {why === "late" && !isAsking && (
        <>
          {" "}
          <button
            type="button"
            className={LINK_LOOK}
            onClick={() => {
              place.current?.focus();
              again();
            }}
          >
            {t("knowledge.search.again")}
          </button>
        </>
      )}
    </p>
  );
}

export function PageHit(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly hit: KnowledgePageHit;
  /** The language of the source, where it is known. */
  readonly lang?: string | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, hit, lang } = props;
  const words = useElementWords(props.compiled);
  const kind = hit.original.kind === "file" ? "files" : "wiki";
  const date = t(`knowledge.date.${knowledgeDateWords(kind, hit)}`, {
    read: formatDate(locale, hit.readAt),
    day: hit.date === null ? "" : formatIsoDate(hit.date, locale),
  });
  return (
    <li className={ITEM} data-knowledge-hit={hit.key}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          to="/r/$ref/e/knowledge/$source/$page"
          params={{ ref: currentRef, source: hit.source, page: hit.key }}
          search={hit.heading > 0 ? { at: hit.heading } : {}}
          className={`${LINK_LOOK} break-words font-semibold`}
          lang={lang}
        >
          {hit.title}
        </Link>
        <Chip className="whitespace-nowrap">{t("knowledge.notApproved")}</Chip>
      </div>
      <span className={LINE}>{placeText(t, hit)}</span>
      <span className={LINE}>
        {[
          words(hit.element),
          hit.version === null
            ? t("knowledge.search.versionUnknown")
            : t("knowledge.search.version", { version: hit.version }),
          date,
        ]
          .filter((part) => part !== undefined)
          .join(" · ")}
        {hit.outdated && ` · ${t("knowledge.date.outdated")}`}
      </span>
      {hit.weak && <LooseMark />}
      {hit.passage.length > 0 && (
        <p className="m-0 mt-1 max-w-[80ch] break-words text-text-2" lang={lang}>
          <MarkedText pieces={hit.passage} />
        </p>
      )}
    </li>
  );
}

export function TableHit(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly hit: KnowledgeTableHit;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { hit } = props;
  const { table } = hit;
  const words = useElementWords(props.compiled);
  const number = new Intl.NumberFormat(locale);
  return (
    <li className={ITEM} data-knowledge-hit={table.key}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          to="/r/$ref/e/knowledge/$source/tables/$table"
          params={{ ref: props.currentRef, source: hit.source, table: table.key }}
          className={`${LINK_LOOK} font-mono [overflow-wrap:anywhere]`}
        >
          {tableName(table)}
        </Link>
        <Chip className="whitespace-nowrap">{t("knowledge.notApproved")}</Chip>
      </div>
      <span className={LINE}>
        {[
          hit.sourceName,
          t("knowledge.tables.columns", {
            count: table.columns,
            number: number.format(table.columns),
          }),
          ...(table.match === null ? [] : [t(`knowledge.tables.match.${table.match}`)]),
        ].join(" · ")}
      </span>
      <span className={LINE}>
        {[
          words(hit.element),
          t("knowledge.search.uploaded", { date: formatDate(locale, hit.uploadedAt) }),
        ]
          .filter((part) => part !== undefined)
          .join(" · ")}
      </span>
      {table.found.map((column) => (
        <span key={column.name} className="mt-1 line-clamp-2 break-words text-[13px] text-text-2">
          <span className="font-mono">{column.name}</span>
          {column.description !== null && ` – ${column.description}`}
        </span>
      ))}
    </li>
  );
}

/** The way to „Wissen“ of the systems found, with the same words in its field. */
export function SystemLinks(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly systems: readonly { readonly element: ElementKey }[];
  readonly text: string;
}) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-sm">
      {props.systems.map(({ element }) => (
        <li key={element} className="min-w-0">
          <Link
            to="/r/$ref/e/$key"
            params={{ ref: props.currentRef, key: element }}
            hash={KNOWLEDGE_ID}
            state={{ knowledgeQuery: props.text }}
            className={`${LINK_LOOK} break-words`}
          >
            {elementName(props.compiled, element)}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Systems that are offered: the first ones have the most hits. */
export const SYSTEMS_SHOWN = 6;

/** „Wissen zu Systemen“ below the documents on „Anleitungen“: the systems first, since a search inside one finds the right page far more often. */
export function KnowledgeEverywhere(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly found: KnowledgeFound;
  readonly text: string;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const { currentRef, compiled, found } = props;
  const isLoose =
    found.complete &&
    found.systems.length + found.tables.hits.length === 0 &&
    found.pages.hits.every(({ weak }) => weak);
  return (
    <section
      aria-labelledby={heading}
      data-knowledge-everywhere=""
      className="rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <h2 id={heading} className="m-0 font-semibold text-base">
        {t("knowledge.search.everywhere")}
      </h2>
      <p className="m-0 text-[13px] text-text-muted">
        {t("knowledge.search.everywhereHelp")}
        {!found.complete && ` ${t("knowledge.search.indexing")}`}
        {isLoose && ` ${t("knowledge.search.allLoose")}`}
      </p>
      {found.systems.length > 0 && (
        <div className="mt-3">
          <h3 className="m-0 mb-1 font-semibold text-sm">{t("knowledge.search.inSystem")}</h3>
          <SystemLinks
            currentRef={currentRef}
            compiled={compiled}
            systems={found.systems.slice(0, SYSTEMS_SHOWN)}
            text={props.text}
          />
        </div>
      )}
      <ul className="m-0 mt-3 flex list-none flex-col gap-4 p-0 empty:hidden">
        {found.tables.hits.map((hit) => (
          <TableHit
            key={`${hit.source} ${hit.table.key}`}
            currentRef={currentRef}
            compiled={compiled}
            hit={hit}
          />
        ))}
        {found.pages.hits.map((hit) => (
          <PageHit
            key={`${hit.source} ${hit.key}`}
            currentRef={currentRef}
            compiled={compiled}
            hit={hit}
          />
        ))}
      </ul>
    </section>
  );
}
