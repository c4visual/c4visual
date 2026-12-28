/**
 * The search at the top of „Wissen“ (#666): everything there is about this system, in the order in which it can be trusted. While somebody searches, the hits
 * stand in place of the section's parts. Documents are always those of the open version: on `main` from the knowledge search, elsewhere from the search in
 * that version's texts. While the index is being made the page says so, and never that there is nothing.
 */
import {
  KNOWLEDGE_QUERY_LENGTH_MAX,
  type KnowledgeLayer,
  type KnowledgeSource,
} from "@c4visual/api-contract";
import {
  type DocumentKey,
  isElementKey,
  type ModelDocument,
  type Module,
  type System,
  systemOf,
} from "@c4visual/model";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { DEFAULT_REF } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { LINK_LOOK } from "../documents/document-look";
import { MarkedText, useDocumentPlace, useDocumentSearch } from "../documents/document-search";
import { StandingMark, useDocumentStates } from "../documents/document-standing";
import { fieldClass } from "../edit/fields";
import { ReportButton } from "../reader-reports/report-button";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { PageHit, SYSTEMS_SHOWN, SystemLinks, TableHit } from "./hits";
import { chapterText } from "./original";
import {
  hitsHere,
  isSearchable,
  searchTextOf,
  useKnowledgeSearch,
  useSettledSearch,
} from "./search-data";
import { languageName } from "./source-dialog";

const HITS = 20;
const PAGES: readonly KnowledgeLayer[] = ["pages"];

interface Props {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly element: System | Module;
  /** Everything „Wissen“ shows. */
  readonly documents: readonly ModelDocument[];
  readonly sources: readonly KnowledgeSource[];
  /** The sources are not known yet: nobody can say that there is nothing. */
  readonly isLoading: boolean;
  /** The parts of the section, there while nobody searches. */
  readonly children: ReactNode;
}

export function KnowledgeSearch(props: Props) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const id = useId();
  const [text, setText] = useQueryInHistory();
  const { sources, children } = props;
  const texts = useMemo(
    () => props.documents.filter(({ file }) => file !== undefined).map(({ key }) => key),
    [props.documents],
  );
  const live = sources.filter(({ details }) => (details?.live?.pages ?? 0) > 0);
  const pages = live.filter(({ details }) => details?.kind !== "dictionary");
  const hasTables = audience === "expert" && live.length > pages.length;
  // Nothing to look in: no field that could only find nothing.
  if (texts.length === 0 && pages.length === 0 && !hasTables) return children;
  const isSearching = isSearchable(text);
  return (
    <>
      <div className="px-[18px] pb-3.5 print:hidden">
        <label htmlFor={id} className="sr-only">
          {t("knowledge.search.label", { name: props.element.name })}
        </label>
        <input
          id={id}
          type="search"
          value={text}
          maxLength={KNOWLEDGE_QUERY_LENGTH_MAX}
          placeholder={t("knowledge.search.label", { name: props.element.name })}
          autoComplete="off"
          onChange={(event) => setText(event.currentTarget.value)}
          className={fieldClass(undefined, "min-h-11 w-full max-w-[520px] px-3")}
        />
      </div>
      {isSearching && (
        <Results {...props} text={text} texts={texts} pages={pages} hasTables={hasTables} />
      )}
      {/* They stay, so that nothing that was opened in them is lost. */}
      <div hidden={isSearching}>{children}</div>
    </>
  );
}

/** The words of the field, also in the entry of the browser's history: „Zurück“ from a hit finds them again, and a link can bring some. */
function useQueryInHistory(): [string, (text: string) => void] {
  const shown = useLocation({ select: ({ state }) => state.knowledgeQuery ?? "" });
  const navigate = useNavigate();
  const [text, setText] = useState(shown);
  const settled = useSettledSearch(text);
  /** What the history has from here, or this field from there. */
  const same = useRef(shown);
  useEffect(() => {
    if (shown === same.current) return;
    same.current = shown;
    setText(shown);
  }, [shown]);
  useEffect(() => {
    if (settled === same.current) return;
    same.current = settled;
    void navigate({
      to: ".",
      search: true,
      hash: true,
      state: settled === "" ? {} : { knowledgeQuery: settled },
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
    });
  }, [settled, navigate]);
  return [text, setText];
}

function Results(
  props: Props & {
    readonly text: string;
    readonly texts: readonly DocumentKey[];
    readonly pages: readonly KnowledgeSource[];
    readonly hasTables: boolean;
  },
) {
  const { t } = useTranslation();
  const { currentRef, compiled, element, sources, texts } = props;
  const { model } = compiled;
  const asked = useSettledSearch(props.text);
  const isMain = currentRef === DEFAULT_REF;
  const hasTexts = texts.length > 0;
  const layers = useMemo((): KnowledgeLayer[] => {
    const some: KnowledgeLayer[] = [];
    if (isMain && hasTexts) some.push("documents");
    if (props.hasTables) some.push("tables");
    if (props.pages.length > 0) some.push("pages");
    return some;
  }, [isMain, hasTexts, props.hasTables, props.pages.length]);
  const search = useKnowledgeSearch(asked, {
    element: element.key,
    layers,
    limit: HITS,
    enabled: true,
  });
  const inVersion = useDocumentSearch(currentRef, props.text, {
    any: !isMain && hasTexts,
    documents: [...texts],
    limit: HITS,
  });
  const isPending =
    props.isLoading ||
    asked !== searchTextOf(props.text) ||
    search.pending ||
    (!isMain && inVersion.pending);
  const isFailed = !isPending && (search.failed || inVersion.failed);
  const isIndexing = search.data?.complete === false;

  const here = search.data === undefined ? undefined : hitsHere(compiled, search.data);
  const documents = (
    isMain
      ? (search.data?.documents.hits ?? [])
      : (inVersion.found?.hits ?? []).map(({ document, passage }) => ({
          ...{ document, passage: passage ?? [], path: [] as string[], heading: 0 },
        }))
  ).flatMap((hit) => {
    const document = findElement(model, hit.document);
    return document?.kind === "document" ? [{ ...hit, document }] : [];
  });
  const moreDocuments = isMain
    ? search.data?.documents.more === true
    : (inVersion.found?.total ?? 0) > documents.length;
  const tables = here?.tables.hits ?? [];
  const pages = here?.pages.hits ?? [];
  const count = documents.length + tables.length + pages.length;
  const isMore = moreDocuments || here?.tables.more === true || here?.pages.more === true;
  const languages = new Map(sources.map(({ id, details }) => [id, details?.language ?? undefined]));
  const isNothing = count === 0 && !isPending && !isFailed && !isIndexing;
  return (
    <div data-knowledge-results="" className="border-border border-t">
      <p role="status" className="m-0 px-[18px] pt-3 text-[13px] text-text-muted">
        {isPending
          ? t("knowledge.search.pending")
          : isFailed
            ? t("knowledge.search.failed")
            : [
                ...(count > 0
                  ? [t(isMore ? "knowledge.search.best" : "knowledge.search.count", { count })]
                  : []),
                ...(isIndexing ? [t("knowledge.search.indexing")] : []),
                ...(isNothing ? [t("knowledge.search.nothing", { text: asked })] : []),
              ].join(" ")}
      </p>
      {isFailed && (
        <div className="px-[18px] pt-2">
          <Button onClick={search.retry}>{t("knowledge.page.retry")}</Button>
        </div>
      )}
      {isNothing && <Nothing {...props} />}
      <div aria-busy={isPending} className={cn(isPending && "opacity-60")}>
        {documents.length > 0 && (
          <Group title={t("knowledge.search.documents")}>
            <DocumentHits currentRef={currentRef} compiled={compiled} hits={documents} />
          </Group>
        )}
        {tables.length > 0 && (
          <Group title={t("knowledge.tables.title")}>
            {tables.map((hit) => (
              <TableHit
                key={`${hit.source} ${hit.table.key}`}
                currentRef={currentRef}
                compiled={compiled}
                hit={hit}
              />
            ))}
          </Group>
        )}
        {pages.length > 0 && (
          <Group title={t("knowledge.title")}>
            {pages.map((hit) => (
              <PageHit
                key={`${hit.source} ${hit.key}`}
                currentRef={currentRef}
                compiled={compiled}
                hit={hit}
                lang={languages.get(hit.source)}
              />
            ))}
          </Group>
        )}
      </div>
      <Elsewhere {...props} asked={asked} enabled={!isPending && !isFailed} />
      <div className="h-3.5" />
    </div>
  );
}

function Group(props: { readonly title: string; readonly children: ReactNode }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="px-[18px] pt-3.5">
      <h3 id={heading} className="m-0 mb-2.5 font-semibold text-sm">
        {props.title}
      </h3>
      <ul className="m-0 flex list-none flex-col gap-4 p-0">{props.children}</ul>
    </section>
  );
}

function DocumentHits(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly hits: readonly {
    readonly document: ModelDocument;
    readonly path: readonly string[];
    readonly heading: number;
    readonly passage: readonly { readonly text: string; readonly found: boolean }[];
  }[];
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const placeOf = useDocumentPlace();
  const { states } = useDocumentStates(props.currentRef, true);
  return props.hits.map(({ document, path, heading, passage }) => (
    <li key={document.key} data-knowledge-hit={document.key} className="min-w-0 text-sm">
      <Link
        to="/r/$ref/e/documents/$key"
        params={{ ref: props.currentRef, key: document.key }}
        search={{ scenario: undefined, at: heading > 0 ? heading : undefined }}
        className={cn(LINK_LOOK, "break-words font-semibold")}
        lang={content}
      >
        {document.name}
      </Link>
      <span className="block break-words text-[13px] text-text-muted">
        {[placeOf(props.compiled, document), chapterText(t, path)]
          .filter((part) => part !== undefined)
          .join(" · ")}
      </span>
      <StandingMark document={document} states={states} />
      {passage.length > 0 && (
        <p className="m-0 mt-1 max-w-[80ch] break-words text-text-2" lang={content}>
          <MarkedText pieces={passage} />
        </p>
      )}
    </li>
  ));
}

/** What helps when nothing was found: another word, a word in the language of a source, or a word to those who look after the system. */
function Nothing(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly element: System | Module;
  readonly pages: readonly KnowledgeSource[];
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { element } = props;
  const foreign = new Set(
    props.pages.flatMap(({ details }) =>
      details?.language == null || details.language.split("-")[0] === locale
        ? []
        : [languageName(details.language, locale)],
    ),
  );
  return (
    <div className="flex flex-col items-start gap-2 px-[18px] pt-1.5 text-[13px]">
      <p className="m-0">
        {t("knowledge.search.otherWord")}
        {foreign.size > 0 &&
          ` ${t("knowledge.search.otherLanguage", {
            languages: new Intl.ListFormat(locale).format(foreign),
          })}`}
      </p>
      <ReportButton
        currentRef={props.currentRef}
        commit={props.compiled.commit}
        places={[{ element: element.key, label: element.name }]}
        inline
      />
    </div>
  );
}

/** Where else there is something, asked for once the answer of this system stands there. */
function Elsewhere(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly element: System | Module;
  readonly asked: string;
  readonly pages: readonly KnowledgeSource[];
  readonly enabled: boolean;
}) {
  const { t } = useTranslation();
  const { compiled, element, asked } = props;
  const { model } = compiled;
  const { data, pending } = useKnowledgeSearch(asked, {
    layers: PAGES,
    limit: 1,
    enabled: props.enabled,
  });
  if (data === undefined || pending) return null;
  const system = systemOf(model, element.key);
  const others = hitsHere(compiled, data).systems.filter(
    (one) => isElementKey(one.element, "element") && systemOf(model, one.element) !== system,
  );
  if (others.length === 0) return null;
  return (
    <div className="px-[18px] pt-4" data-knowledge-elsewhere="">
      <h3 className="m-0 mb-1 font-semibold text-sm">{t("knowledge.search.elsewhere")}</h3>
      <SystemLinks
        currentRef={props.currentRef}
        compiled={compiled}
        systems={others.slice(0, SYSTEMS_SHOWN)}
        text={asked}
      />
    </div>
  );
}
