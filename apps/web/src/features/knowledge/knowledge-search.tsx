/**
 * The search at the top of „Wissen“ (#666): everything there is about this system, in the order in which it can be trusted. While somebody searches, the hits
 * stand in place of the section's parts. Documents are always those of the open version: on `main` from the knowledge search, elsewhere from the search in
 * that version's texts. While the index is being made the page says so, and never that there is nothing.
 */
import {
  DOCUMENT_SEARCH_LENGTH_MAX,
  KNOWLEDGE_QUERY_LENGTH_MAX,
  type KnowledgeLayer,
  type KnowledgePageHit,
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
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { DEFAULT_REF } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { ApprovalMark } from "../documents/approval-mark";
import { LINK_LOOK } from "../documents/document-look";
import { MarkedText, useDocumentPlace } from "../documents/document-search";
import { StandingMark, useDocumentStates } from "../documents/document-standing";
import { documentSearchQuery } from "../documents/queries";
import { fieldClass } from "../edit/fields";
import { ReportButton } from "../reader-reports/report-button";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { LooseMark, PageHit, SYSTEMS_SHOWN, SystemLinks, TableHit, WordsOnly } from "./hits";
import { useKeptRoom } from "./kept-room";
import { hasKnowledgeSources } from "./knowledge-section-id";
import { chapterText } from "./original";
import {
  hitsHere,
  isSearchable,
  searchTextOf,
  useKnowledgeSearch,
  useSettledSearch,
  useWakeKnowledgeSearch,
} from "./search-data";
import { languageName } from "./source-dialog";

const HITS = 20;
/** Of each group from the start: the best page of a manual stands in sight below many tables. */
const FIRST = 5;
const PAGES: readonly KnowledgeLayer[] = ["pages"];

interface Props {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly element: System | Module;
  /** Everything „Wissen“ shows. */
  readonly documents: readonly ModelDocument[];
  readonly sources: readonly KnowledgeSource[];
  /** Whether what others wrote is shown at all (ADR-0055): the search then names other systems, too. */
  readonly showsSources: boolean;
  /** The sources are not known yet: nobody can say that there is nothing. */
  readonly isLoading: boolean;
  /** They could not be loaded: tries again. */
  readonly onReload: (() => void) | undefined;
  /** Around the card, which is its only child: it keeps the page as long as it was. */
  readonly room: RefObject<HTMLElement | null>;
  /** The parts of the section, there while nobody searches. */
  readonly children: ReactNode;
}

export function KnowledgeSearch(props: Props) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const id = useId();
  const wake = useWakeKnowledgeSearch();
  const { text, asked, setText } = useQueryInHistory();
  const { sources, children } = props;
  const texts = useMemo(
    () => props.documents.filter(({ file }) => file !== undefined).map(({ key }) => key),
    [props.documents],
  );
  const live = sources.filter(({ details }) => (details?.live?.pages ?? 0) > 0);
  const pages = live.filter(({ details }) => details?.kind !== "dictionary");
  const hasTables = audience === "expert" && live.length > pages.length;
  // Nothing to look in: no field that could only find nothing.
  const hasField = texts.length > 0 || pages.length > 0 || hasTables;
  // Documents of another version than `main` are searched by words only.
  const mayGoByMeaning =
    hasKnowledgeSources(props.currentRef) &&
    (pages.length > 0 || (texts.length > 0 && props.currentRef === DEFAULT_REF));
  const isSearching = hasField && isSearchable(text);
  const below = useRef<HTMLDivElement>(null);
  useKeptRoom(props.room, below, isSearching);
  return (
    <>
      {hasField && (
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
            onFocus={() => mayGoByMeaning && wake()}
            onChange={(event) => setText(event.currentTarget.value)}
            className={fieldClass(undefined, "min-h-11 w-full max-w-[520px] px-3")}
          />
        </div>
      )}
      <div ref={below}>
        {isSearching && (
          <Results
            {...props}
            text={text}
            asked={asked}
            texts={texts}
            pages={pages}
            hasTables={hasTables}
          />
        )}
        {/* In the same place with a field and without one, and while somebody searches: they stay, so that nothing that was opened in them is lost. */}
        <div hidden={isSearching}>{children}</div>
      </div>
    </>
  );
}

/** The words of the field, also in the entry of the browser's history: „Zurück“ from a hit finds them again, and a link can bring some. */
function useQueryInHistory() {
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
  return { text, asked: settled, setText };
}

function Results(
  props: Props & {
    readonly text: string;
    /** The same once somebody pauses. */
    readonly asked: string;
    readonly texts: readonly DocumentKey[];
    readonly pages: readonly KnowledgeSource[];
    readonly hasTables: boolean;
  },
) {
  const { t } = useTranslation();
  const { currentRef, compiled, element, sources, texts, asked } = props;
  const { model } = compiled;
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
    ref: currentRef,
    element: element.key,
    layers,
    limit: HITS,
    enabled: true,
  });
  const searchesVersion = !isMain && hasTexts;
  const inVersion = useQuery({
    ...documentSearchQuery(currentRef, asked.slice(0, DOCUMENT_SEARCH_LENGTH_MAX), {
      documents: [...texts],
      limit: HITS,
    }),
    enabled: searchesVersion && isSearchable(asked),
    placeholderData: keepPreviousData,
  });
  const isPending =
    props.isLoading ||
    asked !== searchTextOf(props.text) ||
    search.pending ||
    (searchesVersion && (inVersion.isPending || inVersion.isPlaceholderData));
  const isFailed =
    !isPending &&
    (search.failed || (searchesVersion && inVersion.isError) || props.onReload !== undefined);
  const isIndexing = search.data?.complete === false;

  const here = search.data === undefined ? undefined : hitsHere(compiled, search.data);
  const documents = (
    isMain
      ? (search.data?.documents.hits ?? [])
      : (inVersion.data?.hits ?? []).map(({ document, passage }) => ({
          ...{ document, passage: passage ?? [], path: [] as string[], heading: 0, weak: false },
        }))
  ).flatMap((hit) => {
    const document = findElement(model, hit.document);
    return document?.kind === "document" ? [{ ...hit, document }] : [];
  });
  const moreDocuments = isMain
    ? search.data?.documents.more === true
    : (inVersion.data?.total ?? 0) > documents.length;
  const { states } = useDocumentStates(currentRef, documents.length > 0);
  const tables = here?.tables.hits ?? [];
  const pages = here?.pages.hits ?? [];
  const count = documents.length + tables.length + pages.length;
  const isMore = moreDocuments || here?.tables.more === true || here?.pages.more === true;
  const languages = new Map(sources.map(({ id, details }) => [id, details?.language ?? undefined]));
  const byMeaning = search.data?.by === "meaning";
  // A hint and no verdict: some of them are the right answer, so they stay where they are and only the words above them change.
  const isLoose =
    !isIndexing &&
    count > 0 &&
    tables.length === 0 &&
    [...documents, ...pages].every(({ weak }) => weak);
  const isNothing = count === 0 && !isPending && !isFailed && !isIndexing;
  // By words a question finds no page in another language, and the hits do not show that. By meaning it would, unless there is nothing at all.
  const byWords = search.data?.by === "words" && !isPending && !isFailed && !isIndexing;
  const wordsOnly = byWords ? search.wordsOnly : { ...search.wordsOnly, why: undefined };
  // To ask again helps more than a word in another language.
  const isLater = wordsOnly.why === "late";
  const unfound = useOtherLanguages(
    isNothing || byWords ? props.pages : [],
    pages.map((hit) => languages.get(hit.source)),
  );
  const drawDocument = (hit: (typeof documents)[number]) => (
    <DocumentHit
      key={hit.document.key}
      currentRef={currentRef}
      compiled={compiled}
      states={states}
      hit={hit}
    />
  );
  const drawPage = (hit: KnowledgePageHit) => (
    <PageHit
      key={`${hit.source} ${hit.key}`}
      currentRef={currentRef}
      compiled={compiled}
      hit={hit}
      lang={languages.get(hit.source)}
    />
  );
  return (
    <div data-knowledge-results="" className="border-border border-t">
      <p role="status" className="m-0 px-[18px] pt-3 text-[13px] text-text-muted">
        {isPending
          ? t("knowledge.search.pending")
          : isFailed
            ? t("knowledge.search.failed")
            : [
                ...(isLoose
                  ? [t("knowledge.search.allLoose")]
                  : count > 0
                    ? [
                        t(
                          `knowledge.search.${!isMore ? "count" : byMeaning ? "nearest" : "best"}`,
                          { count },
                        ),
                      ]
                    : []),
                ...(isIndexing ? [t("knowledge.search.indexing")] : []),
                ...(isNothing ? [t("knowledge.search.nothing", { text: asked })] : []),
              ].join(" ")}
      </p>
      {isFailed && (
        <div className="px-[18px] pt-2">
          <Button
            onClick={() => {
              if (search.failed) search.retry();
              if (searchesVersion && inVersion.isError) void inVersion.refetch();
              props.onReload?.();
            }}
          >
            {t("knowledge.page.retry")}
          </Button>
        </div>
      )}
      <WordsOnly state={wordsOnly} className="px-[18px] pt-1.5" />
      {(isNothing || (isLoose && !isPending && !isFailed)) && (
        <Nothing {...props} otherLanguages={isLater ? undefined : unfound} />
      )}
      {!isNothing && !isLoose && !isLater && unfound !== undefined && (
        <p className="m-0 px-[18px] pt-1.5 text-[13px]">{unfound}</p>
      )}
      <div aria-busy={isPending} className={cn(isPending && "opacity-60")}>
        {documents.length > 0 && (
          <Group title={t("knowledge.search.documents")}>{documents.map(drawDocument)}</Group>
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
        {pages.length > 0 && <Group title={t("knowledge.title")}>{pages.map(drawPage)}</Group>}
      </div>
      <Elsewhere
        {...props}
        enabled={!isPending && !isFailed && props.showsSources && hasKnowledgeSources(currentRef)}
      />
      <div className="h-3.5" />
    </div>
  );
}

/** `children`: one entry for each hit. */
function Group(props: { readonly title: string; readonly children: readonly ReactNode[] }) {
  const { t } = useTranslation();
  const heading = useId();
  const list = useId();
  const [showsAll, setShowsAll] = useState(false);
  const rest = props.children.length - FIRST;
  return (
    <section aria-labelledby={heading} className="px-[18px] pt-3.5">
      <h3 id={heading} className="m-0 mb-2.5 font-semibold text-sm">
        {props.title}
      </h3>
      <ul id={list} className="m-0 flex list-none flex-col gap-4 p-0">
        {showsAll ? props.children : props.children.slice(0, FIRST)}
      </ul>
      {rest > 0 && (
        <Button
          className="mt-3 min-h-9"
          aria-expanded={showsAll}
          aria-controls={list}
          onClick={() => setShowsAll(!showsAll)}
        >
          {t(showsAll ? "knowledge.search.less" : "knowledge.search.rest", { count: rest })}
          <span className="sr-only">: {props.title}</span>
        </Button>
      )}
    </section>
  );
}

function DocumentHit(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly states: ReturnType<typeof useDocumentStates>["states"];
  readonly hit: {
    readonly document: ModelDocument;
    readonly path: readonly string[];
    readonly heading: number;
    readonly weak: boolean;
    readonly passage: readonly { readonly text: string; readonly found: boolean }[];
  };
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const placeOf = useDocumentPlace();
  const { document, path, heading, passage } = props.hit;
  return (
    <li data-knowledge-hit={document.key} className="min-w-0 text-sm">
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
      <ApprovalMark currentRef={props.currentRef} document={document} states={props.states} />
      <StandingMark document={document} states={props.states} />
      {props.hit.weak && <LooseMark />}
      {passage.length > 0 && (
        <p className="m-0 mt-1 max-w-[80ch] break-words text-text-2" lang={content}>
          <MarkedText pieces={passage} />
        </p>
      )}
    </li>
  );
}

/** The sentence on sources in a language that is neither the reader's nor that of a page found. */
function useOtherLanguages(
  sources: readonly KnowledgeSource[],
  found: readonly (string | undefined)[],
): string | undefined {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const primary = (language: string | undefined) => language?.split("-")[0];
  const known = new Set([locale, ...found.map(primary)]);
  const others = new Set(
    sources.flatMap(({ details }) =>
      details?.language == null || known.has(primary(details.language))
        ? []
        : [languageName(details.language, locale)],
    ),
  );
  if (others.size === 0) return undefined;
  return t("knowledge.search.otherLanguage", {
    languages: new Intl.ListFormat(locale).format(others),
  });
}

/** What helps when nothing was found: another word, a word in the language of a source, or a word to those who look after the system. */
function Nothing(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly element: System | Module;
  readonly otherLanguages: string | undefined;
}) {
  const { t } = useTranslation();
  const { element } = props;
  return (
    <div className="flex flex-col items-start gap-2 px-[18px] pt-1.5 text-[13px]">
      <p className="m-0">
        {t("knowledge.search.otherWord")}
        {props.otherLanguages !== undefined && ` ${props.otherLanguages}`}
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
    ref: props.currentRef,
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
