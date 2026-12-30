/**
 * The tables and columns of a system's database (#666, ADR-0053 §7 and §9), as somebody has uploaded them: a search over the list, one table with its
 * columns and what the open version's model knows of them, and for Experts where the two say something different. Only in Expert mode; the others read one
 * line that there is a list. The list need not be complete, so nothing here ever says that the database does not have a name.
 */
import {
  DICTIONARY_PART_LENGTH,
  type DictionaryHit,
  type DictionaryTableMatch,
  type DictionaryTableResponse,
  type KnowledgeSource,
} from "@c4visual/api-contract";
import type { CompanyModel, ElementKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link, useCanGoBack } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, useSession } from "../../lib/api";
import { refDisplayKind } from "../../lib/refs";
import { useSettled } from "../../lib/use-settled";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { formatDate } from "../account/api-tokens";
import { LINK_LOOK } from "../documents/document-look";
import { fieldClass } from "../edit/fields";
import { DataLink } from "../masterdata/fields-panel";
import { useCompiled } from "../views/compiled";
import { findElement } from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { DictionaryInUse } from "./dictionary";
import {
  dictionaryDifferencesQuery,
  dictionarySearchQuery,
  dictionaryTableQuery,
  tableName,
  visitorDictionaryQuery,
} from "./dictionary-data";
import { type KnowledgeReading, useKnowledgeRights } from "./knowledge-data";
import { useLifecycleText } from "./lifecycle";
import { OF_DICTIONARY, OriginMark } from "./origin";
import { elementName } from "./search-data";

const CARD = "min-w-0 rounded-xl border border-border bg-surface";
const HEAD = "px-3 py-2 text-left font-semibold text-text-muted text-xs first:pl-[18px]";
const CELL = "px-3 py-2 align-top first:pl-[18px]";
const DELAY_MS = 300;

export function DictionaryPage(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
  readonly reading: KnowledgeReading;
  /** The key of a table; without one the search. */
  readonly table: string | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const { currentRef, source, reading, table } = props;
  /** Held here, so that it is still there on the way back from a table. */
  const [text, setText] = useState("");
  const model = useCompiled(currentRef).data?.model;
  const { maintains } = useKnowledgeRights(currentRef);
  const isExpert = audience === "expert";
  const isVisitor = useSession().data?.publicDemo === true;
  const lang = source.details?.language ?? undefined;
  const live = source.details?.live ?? null;
  const summary = live?.dictionary ?? null;
  /** Whoever may not look into a prepared list does not get as far as this page. */
  const open = reading.prepared ? source.details?.maintenance?.open : undefined;
  // Half a list looks like a whole one.
  const isRead = open?.status === "filling";
  const hasList = reading.prepared ? !isRead : summary !== null;
  const shown = useQuery({
    ...dictionaryTableQuery(reading, table ?? "", currentRef),
    enabled: isExpert && hasList && table !== undefined,
  });
  // A table that the next list does not have any more does not stay from before.
  const isGone =
    shown.error instanceof ApiRequestError &&
    ["not_found", "bad_request"].includes(shown.error.code);
  const one = table === undefined || isGone ? undefined : shown.data;
  const title = one?.name ?? source.name;
  const kind = refDisplayKind(currentRef);
  const uploadedAt = one?.uploadedAt ?? (reading.prepared ? open?.since : summary?.uploadedAt);
  return (
    <>
      <PageHeader
        eyebrow={t("nav.architecture")}
        trail={<Trail {...props} model={model} />}
        documentTitle={title}
        title={title}
        titleChip={<OriginMark of={OF_DICTIONARY} />}
      />
      {reading.prepared && <DialogNote>{t("knowledge.tables.prepared")}</DialogNote>}
      {(kind === "snapshot" || kind === "commit") && (
        <DialogNote>{t("knowledge.page.today")}</DialogNote>
      )}
      <About source={source} model={model} uploadedAt={uploadedAt}>
        {!reading.prepared && live !== null && summary !== null && (
          <DictionaryInUse tables={live.pages} summary={summary} />
        )}
      </About>
      {!hasList ? (
        <div className={CARD}>
          <PanelMessage>{t(isRead ? "knowledge.tables.isRead" : "knowledge.empty")}</PanelMessage>
        </div>
      ) : !isExpert ? (
        <div className={CARD}>
          <PanelMessage>{t("knowledge.tables.expertOnly")}</PanelMessage>
        </div>
      ) : table === undefined ? (
        <>
          <Search
            currentRef={currentRef}
            reading={reading}
            lang={lang}
            text={text}
            onText={setText}
            visitor={
              isVisitor && uploadedAt !== undefined
                ? { element: source.element, uploadedAt }
                : undefined
            }
          />
          {maintains && (
            <Differences currentRef={currentRef} reading={reading} model={model} locale={locale} />
          )}
        </>
      ) : (
        <OneTable
          currentRef={currentRef}
          reading={reading}
          model={model}
          lang={lang}
          table={one}
          isGone={isGone}
          error={shown.error}
          onRetry={() => void shown.refetch()}
        />
      )}
    </>
  );
}

/**
 * The link somebody pressed is gone with the page before: they go on at `target`. Not when the page was opened by its address: then the browser's own order holds.
 */
function useFocusOnTheWay(key: string | undefined, target: () => HTMLElement | null) {
  const isOpened = useCanGoBack();
  const to = useRef(target);
  to.current = target;
  useEffect(() => {
    const { activeElement } = document;
    if (
      isOpened &&
      key !== undefined &&
      (activeElement === null || activeElement === document.body)
    )
      to.current()?.focus({ preventScroll: true });
  }, [isOpened, key]);
}

/** What the list is and is not, in words, above everything it shows. */
function About(props: {
  readonly source: KnowledgeSource;
  readonly model: CompanyModel | undefined;
  readonly uploadedAt: string | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { source, model, uploadedAt } = props;
  const element = model && findElement(model, source.element);
  const lifecycleText = useLifecycleText(model);
  const lifecycle = model && element && lifecycleText(element, elementName({ model }, element.key));
  return (
    <div className={cn(CARD, "px-[18px] py-3.5 text-[13px]")} data-dictionary-about="">
      <p className="m-0 font-semibold">
        {uploadedAt === undefined
          ? t("knowledge.origin.dictionary")
          : t("knowledge.tables.mark", { date: formatDate(locale, uploadedAt) })}
      </p>
      <p className="m-0 mt-1 text-text-2">{props.children}</p>
      <p className="m-0 mt-1 text-text-2">
        {model !== undefined && element === undefined && `${t("knowledge.notHere")}. `}
        {lifecycle !== undefined && `${lifecycle}. `}
        {t("knowledge.tables.incomplete")}
      </p>
    </div>
  );
}

function Trail(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
  readonly reading: KnowledgeReading;
  readonly table: string | undefined;
  readonly model: CompanyModel | undefined;
}) {
  const { t } = useTranslation();
  const { currentRef, source, model } = props;
  const element = model && findElement(model, source.element);
  const look =
    "text-text-muted no-underline hover:text-text hover:underline [overflow-wrap:anywhere]";
  return (
    <nav aria-label={t("knowledge.page.trail")} className="mb-1 text-[13px] text-text-muted">
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 p-0">
        <li>{t("knowledge.page.source")}</li>
        {element !== undefined && (
          <li className="flex min-w-0 items-center gap-x-1.5">
            <span aria-hidden="true">›</span>
            <Link
              to="/r/$ref/e/$key"
              params={{ ref: currentRef, key: element.key }}
              hash="knowledge"
              className={look}
            >
              {element.name}
            </Link>
          </li>
        )}
        {props.table !== undefined && (
          <li className="flex min-w-0 items-center gap-x-1.5">
            <span aria-hidden="true">›</span>
            <ListLink currentRef={currentRef} reading={props.reading} className={look}>
              {source.name}
            </ListLink>
          </li>
        )}
      </ol>
    </nav>
  );
}

function ListLink(props: {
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

function TableLink(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly table: Pick<DictionaryHit, "key" | "database" | "schema" | "name">;
}) {
  const { currentRef, reading, table } = props;
  return (
    <Link
      to="/r/$ref/e/knowledge/$source/tables/$table"
      params={{ ref: currentRef, source: reading.source, table: table.key }}
      search={reading.prepared ? { prepared: true } : {}}
      className={cn(LINK_LOOK, "font-mono [overflow-wrap:anywhere]")}
    >
      {tableName(table)}
    </Link>
  );
}

function Search(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly lang: string | undefined;
  readonly text: string;
  readonly onText: (text: string) => void;
  /** Of the public demo: what the search needs that they may call. */
  readonly visitor: { readonly element: ElementKey; readonly uploadedAt: string } | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { currentRef, reading, text, visitor } = props;
  const asked = useSettled(text.trim(), DELAY_MS);
  const own = useQuery({
    ...dictionarySearchQuery(reading, asked),
    enabled: visitor === undefined,
  });
  const theirs = useQuery(
    visitorDictionaryQuery(reading, visitor?.element ?? "", visitor?.uploadedAt ?? "", asked),
  );
  const { data, isError, isPlaceholderData, refetch } = visitor === undefined ? own : theirs;
  const isCut = visitor !== undefined && theirs.data?.isCut === true;
  // They get no first tables by name: the search they may call gives nothing without a word.
  const isWaiting = visitor !== undefined && (asked === "" || text.trim() === "");
  // What stands there is still the answer to something else.
  const isSearching = isPlaceholderData || asked !== text.trim();
  const field = useRef<HTMLInputElement>(null);
  useFocusOnTheWay("", () => field.current);
  const number = new Intl.NumberFormat(locale);
  const more = data === undefined ? 0 : data.total - data.tables.length;
  return (
    <section aria-label={t("knowledge.tables.title")} className={CARD} data-dictionary-search="">
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3">
        <label htmlFor={id} className="sr-only">
          {t("knowledge.tables.search")}
        </label>
        <input
          ref={field}
          id={id}
          type="search"
          value={text}
          maxLength={200}
          placeholder={t("knowledge.tables.search")}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => props.onText(event.currentTarget.value)}
          className={fieldClass(undefined, "min-h-10 w-full max-w-[420px] px-3")}
        />
        <p role="status" className="m-0 text-[13px] text-text-muted">
          {data !== undefined &&
            !isSearching &&
            !isWaiting &&
            t(isCut ? "knowledge.tables.first" : "knowledge.tables.count", {
              count: data.total,
              number: number.format(data.total),
            })}
        </p>
      </div>
      {isWaiting ? (
        <PanelMessage>{t("knowledge.tables.visitor")}</PanelMessage>
      ) : isError && data === undefined ? (
        <PanelMessage
          action={<Button onClick={() => void refetch()}>{t("knowledge.page.retry")}</Button>}
        >
          {t("knowledge.tables.loadError")}
        </PanelMessage>
      ) : data === undefined || (isSearching && data.tables.length === 0) ? (
        <PanelMessage>{t("knowledge.page.loading")}</PanelMessage>
      ) : data.tables.length === 0 ? (
        <PanelMessage>
          {asked === ""
            ? t("knowledge.empty")
            : t(
                asked.length < DICTIONARY_PART_LENGTH
                  ? "knowledge.tables.nothingShort"
                  : "knowledge.tables.nothing",
                { text: asked, date: formatDate(locale, data.uploadedAt) },
              )}
        </PanelMessage>
      ) : (
        <ul
          aria-busy={isSearching}
          className={cn("m-0 list-none p-0 text-[13px]", isSearching && "opacity-60")}
        >
          {data.tables.map((table) => (
            <li
              key={table.key}
              className="border-border border-t px-[18px] py-2.5 first:border-t-0"
              data-dictionary-hit={table.match ?? ""}
            >
              <TableLink currentRef={currentRef} reading={reading} table={table} />
              <span className="ml-2 text-text-muted">
                {t("knowledge.tables.columns", {
                  count: table.columns,
                  number: number.format(table.columns),
                })}
                {table.match !== null && ` · ${t(`knowledge.tables.match.${table.match}`)}`}
              </span>
              {table.found.length > 0 && (
                <ul className="m-0 mt-1 list-none p-0">
                  {table.found.map((column) => (
                    <li key={column.name} className="line-clamp-2 break-words text-text-2">
                      <span className="font-mono">{column.name}</span>
                      {column.description !== null && (
                        <span lang={props.lang}>{` – ${column.description}`}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
          {more > 0 && (
            <li className="border-border border-t px-[18px] py-2.5 text-text-muted">
              {t("knowledge.tables.more", { count: more, number: number.format(more) })}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function OneTable(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly model: CompanyModel | undefined;
  readonly lang: string | undefined;
  readonly table: DictionaryTableResponse | undefined;
  readonly isGone: boolean;
  readonly error: Error | null;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  const { currentRef, reading, model, table, isGone, error } = props;
  const card = useRef<HTMLElement>(null);
  useFocusOnTheWay(table?.key, () => card.current);
  if (table === undefined) {
    return (
      <div className={CARD} role={error === null ? "status" : undefined}>
        <PanelMessage
          action={
            error === null ? undefined : isGone ? (
              <ListLink currentRef={currentRef} reading={reading}>
                {t("knowledge.tables.all")}
              </ListLink>
            ) : (
              <Button onClick={props.onRetry}>{t("knowledge.page.retry")}</Button>
            )
          }
        >
          {error === null
            ? t("knowledge.page.loading")
            : t(isGone ? "knowledge.tables.gone" : "knowledge.tables.loadError")}
        </PanelMessage>
      </div>
    );
  }
  const described = model === undefined ? [] : (table.described ?? []);
  // Only when the model's table is this one and no other are its columns told.
  const known = described.filter(({ found }) => found.length === 1);
  return (
    <section
      ref={card}
      tabIndex={-1}
      aria-label={tableName(table)}
      className={cn(CARD, "outline-none")}
      data-dictionary-table={table.key}
    >
      <div className="border-border border-b px-[18px] py-3 text-[13px]">
        <p className="m-0 font-mono text-sm [overflow-wrap:anywhere]">{tableName(table)}</p>
        {described.length === 0 ? (
          model !== undefined && (
            <p className="m-0 mt-1 text-text-muted">{t("knowledge.tables.notDescribed")}</p>
          )
        ) : (
          <ul className="m-0 mt-1 list-none p-0">
            {described.map((match) => (
              <li key={match.table}>
                {t(
                  match.found.length === 1 ? "knowledge.tables.isTable" : "knowledge.tables.maybe",
                )}{" "}
                <ModelTable currentRef={currentRef} model={model} table={match.table} />
                {match.found.length > 1 && (
                  <>
                    . {t("knowledge.tables.others")}{" "}
                    {match.found
                      .filter(({ key }) => key !== table.key)
                      .map((other, index) => (
                        <span key={other.key}>
                          {index > 0 && ", "}
                          <TableLink currentRef={currentRef} reading={reading} table={other} />
                        </span>
                      ))}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="relative overflow-x-auto overflow-y-hidden">
        <table className="w-full border-collapse text-[13px]">
          <caption className="sr-only">
            {t("knowledge.tables.caption", { name: table.name })}
          </caption>
          <thead>
            <tr className="border-border border-b">
              <th scope="col" className={HEAD}>
                {t("knowledge.tables.column")}
              </th>
              <th scope="col" className={HEAD}>
                {t("knowledge.tables.type")}
              </th>
              <th scope="col" className={HEAD}>
                {t("knowledge.tables.key")}
              </th>
              <th scope="col" className={HEAD}>
                {t("knowledge.tables.description")}
              </th>
              {known.length > 0 && (
                <th scope="col" className={HEAD}>
                  {t("knowledge.tables.inModel")}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {table.columns.map((column) => (
              <tr key={column.name} className="border-border border-t first:border-t-0">
                <th scope="row" className={cn(CELL, "text-left font-mono font-normal")}>
                  {column.name}
                </th>
                <td className={cn(CELL, "font-mono")}>{column.type}</td>
                <td className={CELL}>
                  {column.key === null
                    ? t("knowledge.tables.keyUnknown")
                    : t(column.key ? "knowledge.tables.isKey" : "knowledge.tables.noKey")}
                </td>
                <td lang={props.lang} className={cn(CELL, "min-w-[220px] break-words")}>
                  {column.description}
                </td>
                {known.length > 0 && (
                  <td className={cn(CELL, "min-w-[180px]")}>
                    <InModel
                      currentRef={currentRef}
                      model={model}
                      column={column.name}
                      matches={known}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** A table of the model by its name there, with the way to its page. */
function ModelTable(props: {
  readonly currentRef: string;
  readonly model: CompanyModel | undefined;
  readonly table: string;
}) {
  const element = props.model && findElement(props.model, props.table);
  if (element === undefined) return null;
  return (
    <Link
      to="/r/$ref/e/data-sources/$key"
      params={{ ref: props.currentRef, key: element.key }}
      className={LINK_LOOK}
    >
      {element.name}
    </Link>
  );
}

/** What the model says a column stores: the field and the data it belongs to. */
function InModel(props: {
  readonly currentRef: string;
  readonly model: CompanyModel | undefined;
  readonly column: string;
  readonly matches: readonly DictionaryTableMatch[];
}) {
  const { t } = useTranslation();
  const { currentRef, model } = props;
  const found = props.matches.flatMap(({ columns }) =>
    columns.filter((one) => one.found.includes(props.column)),
  );
  if (model === undefined || found.length === 0) return null;
  return (
    <ul className="m-0 list-none p-0">
      {found.map(({ column, maps, found: fits }) => {
        const last = maps.at(-1);
        const field = last === undefined ? undefined : findElement(model, last);
        const own = findElement(model, column);
        // The column of a reference names the role of the key, never its value (ADR-0042 §2).
        const isRole = own?.kind === "column" && own.references !== undefined;
        return (
          <li key={column}>
            {fits.length > 1 && `${t("knowledge.tables.perhaps")} `}
            {field?.kind === "field" ? (
              <>
                <DataLink
                  model={model}
                  currentRef={currentRef}
                  data={field.parent}
                  className={LINK_LOOK}
                />{" "}
                › {field.name}
                {isRole && ` ${t("explore.dataSources.page.roleSuffix")}`}
              </>
            ) : (
              t("knowledge.tables.described")
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Where the model and the list say something different. Neither is right by itself, so both values stand side by side and nothing is judged. */
function Differences(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly model: CompanyModel | undefined;
  readonly locale: string;
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const { currentRef, reading, model } = props;
  const { data, isError, refetch } = useQuery({
    ...dictionaryDifferencesQuery(reading, currentRef),
    enabled: isOpen,
  });
  const number = new Intl.NumberFormat(props.locale);
  return (
    <section
      aria-label={t("knowledge.differences.title")}
      className={CARD}
      data-dictionary-differences=""
    >
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="min-h-11 cursor-pointer px-[18px] py-3 font-semibold text-sm">
          {t("knowledge.differences.title")}
        </summary>
        <div className="border-border border-t px-[18px] py-3 text-[13px]">
          <p className="m-0 text-text-2">{t("knowledge.differences.help")}</p>
          {isError && data === undefined ? (
            <PanelMessage
              action={<Button onClick={() => void refetch()}>{t("knowledge.page.retry")}</Button>}
            >
              {t("knowledge.tables.loadError")}
            </PanelMessage>
          ) : data === undefined ? (
            <p role="status" className="m-0 mt-2 text-text-muted">
              {t("knowledge.page.loading")}
            </p>
          ) : (
            <>
              <p role="status" className="m-0 mt-2">
                {data.described === 0
                  ? t("knowledge.differences.noneDescribed")
                  : t("knowledge.differences.count", {
                      count: data.described,
                      number: number.format(data.described),
                      different: number.format(data.tables.length),
                    })}
              </p>
              <ul className="m-0 mt-2 list-none p-0">
                {data.tables.map((match) => (
                  <li key={match.table} className="border-border border-t py-2.5">
                    <ModelTable currentRef={currentRef} model={model} table={match.table} />
                    <Different
                      currentRef={currentRef}
                      reading={reading}
                      model={model}
                      match={match}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </details>
    </section>
  );
}

function Different(props: {
  readonly currentRef: string;
  readonly reading: KnowledgeReading;
  readonly model: CompanyModel | undefined;
  readonly match: DictionaryTableMatch;
}) {
  const { t } = useTranslation();
  const { currentRef, reading, model, match } = props;
  const { found } = match;
  const yesNo = (value: boolean) =>
    t(value ? "knowledge.differences.isKey" : "knowledge.differences.noKey");
  if (found.length === 0)
    return <p className="m-0 mt-0.5 text-text-2">{t("knowledge.differences.notInList")}</p>;
  return (
    <>
      <p className="m-0 mt-0.5 text-text-2">
        {t(found.length === 1 ? "knowledge.differences.inList" : "knowledge.differences.several")}{" "}
        {found.map((table, index) => (
          <span key={table.key}>
            {index > 0 && ", "}
            <TableLink currentRef={currentRef} reading={reading} table={table} />
          </span>
        ))}
      </p>
      {match.columns.length > 0 && (
        <ul className="m-0 mt-1 list-disc pl-5">
          {match.columns.map(({ column, found: names, type, key }) => {
            const name = (model && findElement(model, column)?.name) ?? column;
            return (
              <li key={column} className="break-words">
                <span className="font-mono">{name}</span>:{" "}
                {[
                  ...(names.length === 0 ? [t("knowledge.differences.notInList")] : []),
                  ...(names.length > 1
                    ? [`${t("knowledge.differences.several")} ${names.join(", ")}`]
                    : []),
                  ...(type === undefined
                    ? []
                    : [t("knowledge.differences.type", { model: type.model, list: type.list })]),
                  ...(key === undefined
                    ? []
                    : [
                        t("knowledge.differences.key", {
                          model: yesNo(key.model),
                          list: yesNo(key.list),
                        }),
                      ]),
                ].join("; ")}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
