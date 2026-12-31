/**
 * Reading a knowledge source in the app (#666, ADR-0053 §7): its tree beside one page. The page is content of somebody else: drawn by the
 * renderer of documents, so never as HTML, nothing loads from another origin, and no address opens by itself. What the page is and is not
 * stands above the text in words. In every mode; only taking a page out for good is an edit.
 */
import {
  type KnowledgeLost,
  type KnowledgePage,
  KnowledgePageGoneDetails,
  type KnowledgeSource,
  type KnowledgeSourceFacts,
  knowledgeDateWords,
  refKind,
} from "@c4visual/api-contract";
import { safeHref } from "@c4visual/markdown";
import { type CompanyModel, systemOf } from "@c4visual/model";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ExternalLinkIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, orUnknown } from "../../lib/api";
import { refDisplayKind } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { useHeadingToReach } from "../documents/arrive-at-heading";
import { LINK_LOOK } from "../documents/document-look";
import { MarkdownView, type PageLink, useMarkdownTree } from "../documents/document-markdown";
import { HeaderButtonIcon } from "../element/element-rail";
import { formatIsoDate } from "../portfolio/portfolio";
import { ReportButton } from "../reader-reports/report-button";
import { useCompiled } from "../views/compiled";
import { findElement } from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { Confirm } from "./confirm";
import { DictionaryPage } from "./dictionary-page";
import { isToBeReplaced, isUsable } from "./file-state";
import {
  type KnowledgeReading,
  knowledgeFilesQuery,
  knowledgePageQuery,
  knowledgeSourceQuery,
  useFileQueue,
  useFreshTree,
  useGrownTree,
  useKnowledgeRights,
  useKnowledgeWrites,
} from "./knowledge-data";
import { KnowledgeTree, type PageOnTheWay } from "./knowledge-tree";
import { useLifecycleWord } from "./lifecycle";
import { lostText } from "./lost";
import { OriginMark, originSentence } from "./origin";
import { originalText } from "./original";
import { PreparedText } from "./page-comparison";
import { siteQuery } from "./site-data";

/** Not there, or an address that was cut off and can never be: trying again helps neither. */
const isGone = (error: unknown) =>
  error instanceof ApiRequestError &&
  ["not_found", "bad_request", "knowledge_page_gone"].includes(error.code);

/** The day an address stopped leading to a page; `undefined` for one that never did. */
function goneSince(error: unknown): string | undefined {
  if (!(error instanceof ApiRequestError) || error.code !== "knowledge_page_gone") return undefined;
  return KnowledgePageGoneDetails.safeParse(error.details).data?.since;
}

const CARD = "min-w-0 rounded-xl border border-border bg-surface";

export function KnowledgeReaderPage(props: {
  readonly currentRef: string;
  readonly source: string;
  readonly prepared: boolean;
  /** The heading a hit of the search leads to. */
  readonly at: number | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, prepared } = props;
  const key = useParams({ strict: false, select: (params) => params.page });
  const table = useParams({ strict: false, select: (params) => params.table });
  // The demo company has none of the install's sources (ADR-0053 §8).
  const isDemo = refKind(currentRef) === "demo";
  const source = useQuery({ ...knowledgeSourceQuery(props.source), enabled: !isDemo });
  const reading = useMemo(() => ({ source: props.source, prepared }), [props.source, prepared]);
  const details = source.data?.details;
  // Whoever may not look into a prepared state gets what any wrong address gets, and is not told that there is one.
  const seesState = !prepared || details?.maintenance?.open?.visible === true;
  const hasPages = prepared ? seesState : (details?.live?.pages ?? 0) > 0;
  const page = useQuery({
    ...knowledgePageQuery(reading, key ?? ""),
    enabled:
      !isDemo &&
      key !== undefined &&
      source.data !== undefined &&
      details?.kind !== "dictionary" &&
      hasPages,
    // The tree keeps its mark until the next page is there; the text does not stay.
    placeholderData: keepPreviousData,
  });
  useFreshTree(props.source, key !== undefined && isGone(page.error));
  /** The page taken out a moment ago: said on the page of the source until another one is opened. */
  const [removed, setRemoved] = useState<string>();
  if (removed !== undefined && key !== undefined && key !== removed) setRemoved(undefined);

  if (isDemo || isGone(source.error))
    return <Nothing currentRef={currentRef}>{t("knowledge.page.sourceGone")}</Nothing>;
  if (source.data === undefined)
    return source.isError ? (
      <Nothing currentRef={currentRef} onRetry={() => void source.refetch()}>
        {t("knowledge.page.loadError")}
      </Nothing>
    ) : (
      <Nothing currentRef={currentRef} status>
        {t("knowledge.page.loading")}
      </Nothing>
    );
  // What was loaded before does not stay when the page is gone meanwhile: somebody may have taken it out for good.
  const isRead = key !== undefined && !page.isPlaceholderData && !isGone(page.error);
  const shown = isRead ? page.data : undefined;
  const since = goneSince(page.error);
  if (!seesState)
    return (
      <Nothing currentRef={currentRef} source={props.source}>
        {t("knowledge.page.notHere")}
      </Nothing>
    );
  if (details?.kind === "dictionary")
    return (
      <DictionaryPage
        currentRef={currentRef}
        source={source.data}
        reading={reading}
        table={table ?? key}
      />
    );
  const way: PageOnTheWay[] =
    key === undefined || page.data === undefined || isGone(page.error)
      ? []
      : [
          ...page.data.above.map((one) => ({ ...one, children: 1 })),
          { key: page.data.key, title: page.data.title, children: page.data.children },
        ];
  return (
    <Reader
      currentRef={currentRef}
      source={source.data}
      reading={reading}
      hasPages={hasPages}
      pageKey={key}
      way={way}
      page={shown}
      at={props.at}
      removed={key === undefined && removed !== undefined}
      onRemoved={setRemoved}
    >
      {!hasPages ? (
        <PanelMessage>{t("knowledge.empty")}</PanelMessage>
      ) : key === undefined ? (
        <PanelMessage>{t("knowledge.page.choose")}</PanelMessage>
      ) : isGone(page.error) ? (
        <PanelMessage
          action={
            <SourceLink currentRef={currentRef} reading={reading}>
              {t("knowledge.page.toSource")}
            </SourceLink>
          }
        >
          {since === undefined
            ? t("knowledge.page.gone")
            : t("knowledge.page.goneSince", { day: formatDate(locale, since) })}
        </PanelMessage>
      ) : page.isError && shown === undefined ? (
        <PanelMessage
          action={<Button onClick={() => void page.refetch()}>{t("knowledge.page.retry")}</Button>}
        >
          {t("knowledge.page.loadError")}
        </PanelMessage>
      ) : (
        <PanelMessage>{t("knowledge.page.loading")}</PanelMessage>
      )}
    </Reader>
  );
}

/** A page without a source: gone, not loaded, or on its way. */
function Nothing(props: {
  readonly currentRef: string;
  readonly status?: boolean;
  readonly onRetry?: () => void;
  /** The source whose pages in use are the way on. */
  readonly source?: string;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const { currentRef, onRetry, source } = props;
  return (
    <>
      <PageHeader eyebrow={t("nav.architecture")} title={t("knowledge.page.source")} />
      <div className={CARD} role={props.status ? "status" : undefined}>
        <PanelMessage
          action={
            onRetry !== undefined ? (
              <Button onClick={onRetry}>{t("knowledge.page.retry")}</Button>
            ) : props.status ? undefined : source !== undefined ? (
              <SourceLink currentRef={currentRef} reading={{ source, prepared: false }}>
                {t("knowledge.page.toSource")}
              </SourceLink>
            ) : (
              <Link
                to="/r/$ref/e"
                params={{ ref: currentRef }}
                className={cn(LINK_LOOK, "text-sm")}
              >
                {t("knowledge.page.toArchitecture")}
              </Link>
            )
          }
        >
          {props.children}
        </PanelMessage>
      </div>
    </>
  );
}

function SourceLink(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Link
      to="/r/$ref/e/knowledge/$source"
      params={{ ref: props.currentRef, source: props.reading.source }}
      search={props.reading.prepared ? { prepared: true } : {}}
      className={props.className ?? cn(LINK_LOOK, "text-sm")}
    >
      {props.children}
    </Link>
  );
}

function Reader(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
  readonly reading: KnowledgeReading;
  readonly hasPages: boolean;
  /** The page the address names, also before it is there. */
  readonly pageKey: string | undefined;
  readonly way: readonly PageOnTheWay[];
  readonly page: KnowledgePage | undefined;
  readonly at: number | undefined;
  readonly removed: boolean;
  readonly onRemoved: (page: string) => void;
  /** What stands in the card while there is no page. */
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const { currentRef, source, reading, pageKey, way, page } = props;
  const model = useCompiled(currentRef).data?.model;
  const { edits } = useKnowledgeRights(currentRef);
  const lang = source.details?.language ?? undefined;
  /**
   * On a phone the tree waits behind a button, and goes away again with the page chosen in it: the page is below it and would come unseen. Without a
   * page it is there.
   */
  const [chosen, setChosen] = useState<{
    readonly at: string | undefined;
    readonly open: boolean;
  }>();
  const showsTree =
    chosen !== undefined && chosen.at === pageKey ? chosen.open : pageKey === undefined;
  const treeId = useId();
  const markId = useId();
  const text = useRef<HTMLElement>(null);
  // A link in the text goes with the text, one in the tree with the tree on a phone: whoever pressed it goes on in the new page.
  const last = useRef(pageKey);
  useEffect(() => {
    if (pageKey === undefined) last.current = undefined;
    if (page === undefined || page.key === last.current) return;
    last.current = page.key;
    const { activeElement } = document;
    // A browser takes the focus from what is hidden only with its next picture.
    const isHidden = activeElement?.checkVisibility?.() === false;
    if (activeElement === null || activeElement === document.body || isHidden)
      text.current?.focus({ preventScroll: true });
  }, [page, pageKey]);
  const progress = usePreparedProgress(source, reading.prepared);
  const kind = refDisplayKind(currentRef);
  const original = page?.original.kind === "web" ? safeHref(page.original.url) : undefined;
  const pageText = (shown: KnowledgePage) => (
    <PageText
      key={shown.key}
      currentRef={currentRef}
      reading={reading}
      page={shown}
      at={props.at}
      markId={markId}
      lang={lang}
    />
  );
  return (
    <>
      <PageHeader
        eyebrow={t("nav.architecture")}
        trail={
          <Trail
            currentRef={currentRef}
            source={source}
            reading={reading}
            way={way}
            model={model}
            lang={lang}
          />
        }
        documentTitle={page?.title ?? source.name}
        title={page === undefined ? source.name : <span lang={lang}>{page.title}</span>}
        actions={
          page === undefined ? undefined : (
            <>
              {original !== undefined && (
                <Button asChild>
                  <a
                    href={original}
                    title={original}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                    className="no-underline"
                  >
                    <HeaderButtonIcon icon={ExternalLinkIcon} />
                    {t("knowledge.page.toOriginal")}
                    <span className="sr-only"> {t("documents.text.newTab")}</span>
                  </a>
                </Button>
              )}
              {!reading.prepared && (
                <ReportPage currentRef={currentRef} source={source} page={page} />
              )}
              {edits && (
                <RemovePage
                  currentRef={currentRef}
                  reading={reading}
                  kind={source.details?.kind}
                  page={page}
                  onRemoved={props.onRemoved}
                />
              )}
            </>
          )
        }
      />
      {props.removed && <Removed />}
      {reading.prepared && (
        <DialogNote>
          {t(progress === "ready" ? "knowledge.page.ready" : "knowledge.page.prepared")}
        </DialogNote>
      )}
      {(kind === "snapshot" || kind === "commit") && (
        <DialogNote>{t("knowledge.page.today")}</DialogNote>
      )}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {props.hasPages && (
          <nav
            aria-label={t("knowledge.page.tree.label")}
            data-knowledge-tree=""
            className={cn(
              CARD,
              "p-3 text-[13px] leading-5 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-196px)] lg:w-[300px] lg:shrink-0 lg:overflow-y-auto print:hidden",
            )}
          >
            <button
              type="button"
              className="sr-only focus:not-sr-only focus:mb-2 focus:block focus:rounded-lg focus:px-1.5 focus:py-1"
              onClick={() => text.current?.focus()}
            >
              {t("knowledge.page.tree.skip")}
            </button>
            <Button
              className="w-full lg:hidden"
              aria-expanded={showsTree}
              aria-controls={treeId}
              onClick={() => setChosen({ at: pageKey, open: !showsTree })}
            >
              {t(showsTree ? "knowledge.page.tree.hide" : "knowledge.page.tree.show")}
            </Button>
            <div id={treeId} className={cn("max-lg:mt-2", !showsTree && "max-lg:hidden")}>
              <KnowledgeTree currentRef={currentRef} reading={reading} lang={lang} way={way} />
            </div>
          </nav>
        )}
        <article
          ref={text}
          tabIndex={-1}
          aria-label={page?.title ?? source.name}
          // Once: a heading somebody arrives at says it instead.
          aria-describedby={props.at === undefined ? markId : undefined}
          // Whatever is brought into sight or gets the focus stops below the line that stays at the top.
          className={cn(CARD, "flex-1 outline-none [&_*]:scroll-mt-14")}
          data-knowledge-page={page?.key}
        >
          <WhoseWord id={markId} source={source} page={page} />
          <About
            source={source}
            prepared={reading.prepared}
            progress={progress}
            page={page}
            model={model}
          />
          {page === undefined ? (
            <div role="status" className="sm:px-1.5">
              {props.children}
            </div>
          ) : (
            <div className="px-6 py-5 max-sm:px-4">
              {reading.prepared ? (
                <PreparedText
                  key={page.key}
                  {...{ currentRef, page, lang }}
                  source={reading.source}
                >
                  {pageText(page)}
                </PreparedText>
              ) : (
                pageText(page)
              )}
            </div>
          )}
        </article>
      </div>
    </>
  );
}

type PreparedProgress = "growing" | "halted" | "ready";

/**
 * How far a prepared state is (#804). `growing`: a file is being read or pages are fetched, so more may come. `ready`: nothing is on its way, and somebody can
 * decide. `halted`: the reading of a site was stopped, so pages are missing. `undefined`: none of these, as with files nobody has sent yet, or not known. The status alone does not tell: files stay `filling`
 * until they are used, because they can be corrected until then.
 */
function usePreparedProgress(
  { id, details }: KnowledgeSource,
  prepared: boolean,
): PreparedProgress | undefined {
  const open = prepared ? details?.maintenance?.open : undefined;
  const isFilling = open?.status === "filling";
  const ofFiles = isFilling && details?.kind === "files";
  const ofSite = isFilling && details?.kind === "wiki";
  const files = useQuery({ ...knowledgeFilesQuery(id), enabled: ofFiles }).data?.open;
  const site = useQuery({ ...siteQuery(id), enabled: ofSite }).data;
  const { state: queued } = useFileQueue(id, files?.state);
  const progress = progressOf();
  const isKnown = open != null && (ofFiles ? files != null : !ofSite || site !== undefined);
  const isGrowing = progress === "growing";
  useGrownTree(
    id,
    isKnown && !isGrowing ? `${open.id} ${open.status} ${files?.changedAt ?? ""}` : undefined,
    isGrowing,
  );
  return progress;

  function progressOf(): PreparedProgress | undefined {
    if (open?.status === "complete") return "ready";
    if (ofSite)
      return site?.progress == null
        ? undefined
        : site.progress.status === "reading"
          ? "growing"
          : "halted";
    if (!ofFiles || files == null) return undefined;
    // Not counted while a file is being read.
    if (files.counts === null) return "growing";
    return files.files.some(isUsable) &&
      !files.files.some((file) => file.status === "waiting" || isToBeReplaced(file, queued))
      ? "ready"
      : undefined;
  }
}

/**
 * „Stimmt nicht oder fehlt?“ (#572) reports about the system: a page of others is no place of the model. What the page is stands in the text, for the person
 * to change. Not where the version lacks the system: nobody would find the report.
 */
function ReportPage(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
  readonly page: KnowledgePage;
}) {
  const { t } = useTranslation();
  const { currentRef, source, page } = props;
  const compiled = useCompiled(currentRef).data;
  const element = compiled && findElement(compiled.model, source.element);
  if (compiled === undefined || element === undefined) return null;
  const address = `${window.location.origin}/r/${encodeURIComponent(currentRef)}/e/knowledge/${source.id}/${page.key}`;
  return (
    <ReportButton
      key={page.key}
      currentRef={currentRef}
      commit={compiled.commit}
      places={[{ element: element.key, label: element.name }]}
      text={t("knowledge.page.reportText", { title: page.title, source: source.name, address })}
    />
  );
}

/** „ERP › Hersteller-Wiki › Einkauf“: where the page stands, each a way back. */
function Trail(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
  readonly reading: KnowledgeReading;
  readonly way: readonly PageOnTheWay[];
  readonly model: CompanyModel | undefined;
  readonly lang: string | undefined;
}) {
  const { t } = useTranslation();
  const { currentRef, source, reading, way, model } = props;
  const element = model && findElement(model, source.element);
  const look =
    "text-text-muted no-underline hover:text-text hover:underline [overflow-wrap:anywhere]";
  const steps: { key: string; link: ReactNode }[] = [
    ...(element === undefined
      ? []
      : [
          {
            key: "element",
            link: (
              <Link
                to="/r/$ref/e/$key"
                params={{ ref: currentRef, key: element.key }}
                className={look}
              >
                {element.name}
              </Link>
            ),
          },
        ]),
    ...(way.length === 0
      ? []
      : [
          {
            key: "source",
            link: (
              <SourceLink currentRef={currentRef} reading={reading} className={look}>
                {source.name}
              </SourceLink>
            ),
          },
        ]),
    ...way.slice(0, -1).map(({ key, title }) => ({
      key,
      link: (
        <Link
          to="/r/$ref/e/knowledge/$source/$page"
          params={{ ref: currentRef, source: reading.source, page: key }}
          search={reading.prepared ? { prepared: true } : {}}
          lang={props.lang}
          className={look}
        >
          {title}
        </Link>
      ),
    })),
  ];
  return (
    <nav aria-label={t("knowledge.page.trail")} className="mb-1 text-[13px] text-text-muted">
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 p-0">
        <li>{t("knowledge.page.source")}</li>
        {steps.map(({ key, link }) => (
          <li key={key} className="flex min-w-0 items-center gap-x-1.5">
            <span aria-hidden="true">›</span>
            {link}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Whose text this is, first on the page and in sight for as long as somebody reads (#802): a hit opens the page at the passage, far below its top. It is one line,
 * whatever the version is called, so that the text can keep clear of it. The name of the source is a help for the eye; it stands below in full.
 */
function WhoseWord(props: {
  readonly id: string;
  readonly source: KnowledgeSource;
  readonly page: KnowledgePage | undefined;
}) {
  const { source, page } = props;
  const { details } = source;
  if (details === null) return null;
  const version = page?.version ?? details.version;
  return (
    <div
      data-whose-word=""
      className="sticky top-0 z-10 flex h-10 items-center gap-2.5 rounded-t-xl border-border border-b bg-surface px-6 max-sm:px-4 print:static"
    >
      <span id={props.id} className="flex min-w-0 max-w-full shrink-0">
        <OriginMark of={{ ...details, version }} isOneLine />
      </span>
      <span aria-hidden="true" className="min-w-0 truncate text-[13px] text-text-muted">
        {source.name}
      </span>
    </div>
  );
}

/** What ADR-0053 §7 asks of every page, in words: whose it is, how far it can be trusted, and what is missing. */
function About(props: {
  readonly source: KnowledgeSource;
  readonly prepared: boolean;
  /** Of a prepared state. */
  readonly progress: PreparedProgress | undefined;
  readonly page: KnowledgePage | undefined;
  readonly model: CompanyModel | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { source, page, model } = props;
  const { details } = source;
  const factsId = useId();
  const [showsAll, setShowsAll] = useState(false);
  const lifecycleOf = useLifecycleWord(model);
  if (details === null) return null;
  const found = model && findElement(model, source.element);
  const element = found?.kind === "system" || found?.kind === "module" ? found : undefined;
  const system = model && element && findElement(model, systemOf(model, element.key));
  const ofModule = element?.kind === "module" ? lifecycleOf(element) : undefined;
  const names =
    element === undefined
      ? t("knowledge.notHere")
      : system === undefined || system.key === element.key
        ? element.name
        : `${system.name} · ${element.name}`;
  const open = details.maintenance?.open;
  // Of what is read here: a prepared state beside a complete one can be incomplete, and the other way round.
  const isIncomplete = props.prepared
    ? open?.status === "stopped" || props.progress === "halted"
    : details.live?.incomplete;
  const state =
    props.progress === "growing"
      ? t("knowledge.page.filling")
      : isIncomplete === true
        ? t("knowledge.incomplete")
        : undefined;
  const isExcerpt = page !== undefined && (details.kind === "wiki" || page.lost.length > 0);
  const facts: [string, string][] = [
    ...(model === undefined
      ? []
      : ([
          [t("knowledge.field.element"), names],
          [t("knowledge.page.lifecycle"), lifecycleOf(system) ?? t("knowledge.unknown")],
          // A module can be on its way out before its system is.
          ...(ofModule === undefined
            ? []
            : ([[t("knowledge.page.lifecycleOfModule"), ofModule]] satisfies [string, string][])),
        ] satisfies [string, string][])),
    [t("knowledge.page.source"), source.name],
    [t("knowledge.field.publisher"), t(`knowledge.publisher.${details.publisher}`)],
    [t("knowledge.field.rightsHolder"), details.rightsHolder ?? t("knowledge.unknown")],
    [t("knowledge.field.licence"), details.licence ?? t("knowledge.unknown")],
    [t("knowledge.field.version"), page?.version ?? details.version ?? t("knowledge.unknown")],
  ];
  /** What tells how far to trust the page stays in sight on a phone, too. */
  const first: [string, string][] =
    page === undefined
      ? []
      : [
          [t("knowledge.page.date"), dateText()],
          [t("knowledge.page.original"), originalText(t, page.original)],
        ];
  function dateText(): string {
    if (page === undefined || details === null) return "";
    const read = formatDate(locale, page.readAt);
    const day = page.date === null ? "" : formatIsoDate(page.date, locale);
    return t(`knowledge.date.${knowledgeDateWords(details.kind, page)}`, { read, day });
  }
  return (
    <div
      className="border-border border-b px-6 py-4 text-[13px] max-sm:px-4"
      data-knowledge-about=""
    >
      <p className="m-0 font-semibold">{originSentence(t, details)}</p>
      {details.publisher === "vendor" && (
        <p className="m-0 mt-1">{t("knowledge.page.vendorStandard")}</p>
      )}
      {isExcerpt && (
        <p className="m-0 mt-1">
          {t("knowledge.page.excerpt")}
          {page.lost.length > 0 && <Lost lost={page.lost} />}
        </p>
      )}
      {page?.outdated === true && <p className="m-0 mt-1">{t("knowledge.date.outdated")}</p>}
      {details.ended && <p className="m-0 mt-1">{t("knowledge.page.ended")}</p>}
      {state !== undefined && <p className="m-0 mt-1">{state}</p>}
      {/* From a tablet on one grid with all of them, these two last, and no button. */}
      <div className="mt-3 gap-x-6 gap-y-1.5 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">
        {first.length > 0 && (
          <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-1.5 sm:contents">
            <Facts facts={first} className="sm:order-1" />
          </dl>
        )}
        <Button
          className="mt-3 w-full sm:hidden"
          aria-expanded={showsAll}
          aria-controls={factsId}
          onClick={() => setShowsAll(!showsAll)}
        >
          {t("knowledge.page.facts")}
        </Button>
        <dl
          id={factsId}
          className={cn(
            "m-0 mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 sm:contents",
            !showsAll && "max-sm:hidden",
          )}
        >
          <Facts facts={facts} />
        </dl>
      </div>
    </div>
  );
}

function Facts(props: {
  readonly facts: readonly (readonly [string, string])[];
  readonly className?: string;
}) {
  return props.facts.map(([label, value]) => (
    <div key={label} className={cn("min-w-0", props.className)}>
      <dt className="text-text-muted text-xs">{label}</dt>
      <dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  ));
}

/** What the original has and this page does not: „2 Tabellen vereinfacht, 1 Diagramm fehlt“. */
function Lost({ lost }: { readonly lost: readonly KnowledgeLost[] }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const parts = lostText(t, locale, lost);
  if (parts === "") return null;
  return <> {t("knowledge.page.lostList", { parts })}</>;
}

function PageText(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly page: KnowledgePage;
  readonly at: number | undefined;
  /** Says whose text it is: read out with the heading somebody arrives at. */
  readonly markId: string;
  readonly lang: string | undefined;
}) {
  const { t } = useTranslation();
  const { currentRef, reading, page } = props;
  const at = useHeadingToReach(props.at, props.markId);
  const tree = useMarkdownTree(page.text, true);
  const { links } = page;
  const PageLinkHere = useCallback<PageLink>(
    ({ page: written, children }) => {
      // The text names a place, the answer the address of the page there. One the source does not have leads nowhere, so its link is only text.
      const to = links.find((link) => link.page === written)?.key;
      return to !== undefined ? (
        <Link
          to="/r/$ref/e/knowledge/$source/$page"
          params={{ ref: currentRef, source: reading.source, page: to }}
          search={reading.prepared ? { prepared: true } : {}}
          className={LINK_LOOK}
        >
          {children}
        </Link>
      ) : (
        children
      );
    },
    [links, currentRef, reading],
  );
  const isLost = (code: KnowledgeLost["code"]) => page.lost.some((one) => one.code === code);
  // What a scanner has read itself is found by the search, but not certain.
  const scan = isLost("recognised-text") ? "recognised" : isLost("scanned") ? "scan" : undefined;
  if (page.unread !== null)
    return (
      <p className="m-0 text-sm">
        {t("knowledge.page.unread")} {t(`knowledge.page.unreadReason.${page.unread}`)}{" "}
        {t("knowledge.page.seeOriginal", { place: originalText(t, page.original) })}
      </p>
    );
  return (
    <>
      {scan !== undefined && <p className="m-0 mb-4 text-sm">{t(`knowledge.page.${scan}`)}</p>}
      {isLost("layout-doubtful") && (
        <p className="m-0 mb-4 text-sm">
          {t("knowledge.page.doubtful", { place: originalText(t, page.original) })}
        </p>
      )}
      {page.text.trim() === "" ? (
        <p className="m-0 text-sm text-text-muted">{t("knowledge.page.noText")}</p>
      ) : (
        <div lang={props.lang}>
          <MarkdownView
            text={page.text}
            tree={tree}
            pictures={page.pictures}
            PageLink={PageLinkHere}
            at={at}
          />
        </div>
      )}
    </>
  );
}

/** Takes the focus: the button that was pressed went with the page. No title: it may be what had to go. */
function Removed() {
  const { t } = useTranslation();
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => note.current?.focus(), []);
  return (
    <div ref={note} tabIndex={-1} className="outline-none">
      <DialogNote role="status">{t("knowledge.page.removed")}</DialogNote>
    </div>
  );
}

function RemovePage(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly kind: KnowledgeSourceFacts["kind"] | undefined;
  readonly page: KnowledgePage;
  readonly onRemoved: (page: string) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { removePage } = useKnowledgeWrites();
  const [asking, setAsking] = useState(false);
  const { currentRef, reading, page } = props;
  const remove = () =>
    removePage.mutate({
      reading,
      page: page.key,
      onRemoved: () => {
        props.onRemoved(page.key);
        void navigate({
          to: "/r/$ref/e/knowledge/$source",
          params: { ref: currentRef, source: reading.source },
          search: reading.prepared ? { prepared: true } : {},
          // Back must not lead to a page that is gone.
          replace: true,
        });
      },
    });
  return (
    <>
      <Button
        onClick={() => {
          removePage.reset();
          setAsking(true);
        }}
      >
        <HeaderButtonIcon icon={Trash2Icon} />
        {t("knowledge.page.remove")}
      </Button>
      {asking && (
        <Confirm
          title={t("knowledge.page.removeTitle", { title: page.title })}
          text={t(
            props.kind === "files" ? "knowledge.page.removeTextFile" : "knowledge.page.removeText",
          )}
          action={t("knowledge.page.remove")}
          error={
            removePage.isError &&
            t(orUnknown(removePage.error, "knowledge.page.removeError", "page"))
          }
          busy={removePage.isPending}
          onConfirm={remove}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
