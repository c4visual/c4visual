/**
 * „Wissensquellen“ on the page of a system or module (#660): documentation others wrote, what is said about it, and a prepared new state for those who
 * decide on it. Readers get the panel once there is a source, those who maintain sources always. The name leads to its pages (`knowledge-page.tsx`).
 */
import type {
  KnowledgeOpenState,
  KnowledgeSource,
  KnowledgeStateResponse,
} from "@c4visual/api-contract";
import type { CompanyModel, LandscapeKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { formatDate } from "../account/api-tokens";
import { LINK_LOOK } from "../documents/document-look";
import { useFocusAfterCard } from "../reader-reports/report-cards";
import { findElement } from "../views/text";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { Confirm } from "./confirm";
import {
  DictionaryChanges,
  DictionaryDetails,
  DictionaryInUse,
  DictionaryUploadDialog,
} from "./dictionary";
import {
  AnswersChange,
  ConfirmedFiles,
  FallingAway,
  FilesDialog,
  PreparedFiles,
  useFilesQuestion,
} from "./files";
import {
  knowledgeFilesQuery,
  knowledgeSourcesQuery,
  knowledgeStateQuery,
  useFileQueue,
  useKnowledgeRights,
  useKnowledgeWrites,
  useSameAge,
} from "./knowledge-data";
import { originalText } from "./original";
import { siteQuery } from "./site-data";
import { ReadSite, SiteButton, SiteProgress } from "./site-reading";
import { languageName, SourceDialog } from "./source-dialog";

/** Sources of one element (`KNOWLEDGE_SOURCES_MAX` of the server). */
const MAX = 20;

export function KnowledgeSourcesPanel(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
  readonly element: LandscapeKey;
}) {
  const { t } = useTranslation();
  const { currentRef, model, element } = props;
  const { maintains, edits } = useKnowledgeRights(currentRef);
  const { data, isError } = useQuery(knowledgeSourcesQuery(currentRef, element));
  const sources = data?.sources ?? [];
  /** Held here and not in the card: when somebody else deletes the source, what was typed stays to be seen. */
  const [editing, setEditing] = useState<KnowledgeSource | "new">();
  const add = useRef<HTMLButtonElement>(null);
  const others = sources.filter(({ details }) => details?.kind !== "dictionary").length;
  const takesDictionary =
    others === sources.length && findElement(model, element)?.kind === "system";
  const prepared = sources.filter(
    ({ details }) => details?.maintenance?.open != null || details?.maintenance?.failed != null,
  ).length;
  const focus = useFocusAfterCard(
    sources.length + prepared,
    () => add.current ?? document.querySelector("main"),
  );
  // What was loaded before stays, and with it a dialog somebody is writing in.
  if (isError && data === undefined)
    return maintains ? (
      <Panel title={t("knowledge.title")} aria-label={t("knowledge.title")}>
        <PanelMessage>{t("knowledge.error.load")}</PanelMessage>
      </Panel>
    ) : null;
  if (data === undefined || (sources.length === 0 && !maintains)) return null;
  return (
    <Panel
      aria-label={t("knowledge.title")}
      title={t("knowledge.title")}
      hint={t("knowledge.hint")}
      className="print:hidden"
      data-knowledge-sources=""
      actions={
        edits && (others < MAX || takesDictionary) ? (
          <Button ref={add} onClick={() => setEditing("new")}>
            {t("knowledge.add")}
          </Button>
        ) : undefined
      }
      {...focus}
    >
      {sources.length === 0 && <PanelMessage>{t("knowledge.none")}</PanelMessage>}
      {sources.length > 0 && (
        <ul className="m-0 list-none p-0">
          {sources.map((source) => (
            <SourceCard
              key={source.id}
              currentRef={currentRef}
              model={model}
              source={source}
              edits={edits}
              container={data.container === true}
              onEdit={() => setEditing(source)}
            />
          ))}
        </ul>
      )}
      {maintains && data.container !== true && (
        <p className="m-0 border-border border-t px-[18px] py-2.5 text-[13px] text-text-muted">
          {t("knowledge.waits")}
        </p>
      )}
      {editing !== undefined && (
        <SourceDialog
          currentRef={currentRef}
          model={model}
          element={element}
          source={editing === "new" ? undefined : editing}
          takesDictionary={takesDictionary}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Panel>
  );
}

type Question = "delete" | "use" | "refuse";

function SourceCard(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
  readonly source: KnowledgeSource;
  readonly edits: boolean;
  /** Whether new content can come in now. */
  readonly container: boolean;
  readonly onEdit: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, source, edits } = props;
  const { details } = source;
  /** The question that is asked, and the prepared state it is about: when that is another one meanwhile, nobody is asked any more. */
  const [asking, setAsking] = useState<{ readonly what: Question; readonly of?: string }>();
  const [bringing, setBringing] = useState(false);
  const { remove, use, refuse } = useKnowledgeWrites();
  const queue = useFileQueue(source.id);
  const takesFiles = details?.kind === "files" && edits && props.container;
  const { data: uploaded } = useQuery({ ...knowledgeFilesQuery(source.id), enabled: takesFiles });
  const failed = use.isError || refuse.isError;
  /** The list is loaded again by now, so the question is about something else: say so here, where it stays. */
  const decided = { onSettled: () => setAsking(undefined), onSuccess: queue.end };
  const ask = (what: Question, of?: string) => {
    use.reset();
    refuse.reset();
    remove.reset();
    setAsking(of === undefined ? { what } : { what, of });
  };
  if (details === null) return null;
  // Only for those who maintain sources: the server leaves it out for everybody else.
  const { maintenance } = details;
  const responsible =
    details.responsible === null ? undefined : findElement(props.model, details.responsible);
  const facts: [string, string | null][] = [
    [t("knowledge.field.kind"), t(`knowledge.kind.${details.kind}`)],
    [t("knowledge.field.publisher"), t(`knowledge.publisher.${details.publisher}`)],
    [t("knowledge.field.rightsHolder"), details.rightsHolder],
    [t("knowledge.field.licence"), details.licence],
    [t("knowledge.field.version"), details.version ?? t("knowledge.unknown")],
    [
      t("knowledge.field.language"),
      details.language === null ? null : languageName(details.language, locale),
    ],
    [
      t("knowledge.field.responsible"),
      details.responsible === null ? null : (responsible?.name ?? t("knowledge.notHere")),
    ],
    ...(maintenance === null
      ? []
      : ([
          [
            t("knowledge.field.basis"),
            maintenance.basis === null
              ? t("knowledge.unanswered")
              : `${t(`knowledge.basis.${maintenance.basis.basis}`)}: ${maintenance.basis.text}`,
          ],
        ] satisfies [string, string][])),
    [
      t("knowledge.field.ai"),
      maintenance !== null && maintenance.aiAnswer === null
        ? t("knowledge.unanswered")
        : t(source.ai ? "knowledge.ai.yes" : "knowledge.ai.no"),
    ],
  ];
  const { live } = details;
  const number = new Intl.NumberFormat(locale);
  const unanswered =
    maintenance === null
      ? 0
      : Number(maintenance.basis === null) + Number(maintenance.aiAnswer === null);
  return (
    <li
      className="border-border border-t px-[18px] py-3.5 first:border-t-0"
      data-knowledge-source={source.id}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 break-words font-semibold text-sm">
          {/* The tables of a dictionary have no page yet (#666). */}
          {live !== null && live.pages > 0 && live.dictionary === null ? (
            <Link
              to="/r/$ref/e/knowledge/$source"
              params={{ ref: currentRef, source: source.id }}
              className={LINK_LOOK}
            >
              {source.name}
            </Link>
          ) : (
            source.name
          )}
        </h3>
        <Chip>{t("knowledge.notApproved")}</Chip>
        {details.ended && <Chip>{t("knowledge.ended")}</Chip>}
        {edits && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              className="min-h-9"
              aria-label={t("knowledge.editNamed", { name: source.name })}
              onClick={props.onEdit}
            >
              {t("knowledge.edit")}
            </Button>
            <Button
              className="min-h-9"
              aria-label={t("knowledge.deleteNamed", { name: source.name })}
              onClick={() => ask("delete")}
            >
              {t("knowledge.delete")}
            </Button>
          </div>
        )}
      </div>
      <p className="m-0 mt-1 text-[13px] text-text-2">
        {live === null ? (
          t("knowledge.empty")
        ) : live.dictionary !== null ? (
          <DictionaryInUse tables={live.pages} summary={live.dictionary} />
        ) : (
          t("knowledge.live", {
            count: live.pages,
            number: number.format(live.pages),
            date: formatDate(locale, live.since),
          })
        )}
        {live?.incomplete === true && ` ${t("knowledge.incomplete")}`}
      </p>
      {details.kind === "dictionary" && edits && props.container && maintenance?.open === null && (
        <Button className="mt-2 min-h-9" onClick={() => setBringing(true)}>
          {t(live === null ? "knowledge.dictionary.bringIn" : "knowledge.dictionary.replace")}
        </Button>
      )}
      {takesFiles && maintenance?.open === null && uploaded !== undefined && (
        <Button className="mt-2 min-h-9" onClick={() => setBringing(true)}>
          {t(live === null ? "knowledge.files.bringIn" : "knowledge.files.replace")}
        </Button>
      )}
      {details.kind === "files" && maintenance !== null && live !== null && (
        <ConfirmedFiles source={source.id} />
      )}
      {maintenance?.failed != null && maintenance.open === null && (
        <DialogNote className="mt-2">
          {t("knowledge.failed", {
            date: formatDate(locale, maintenance.failed.at),
          })}{" "}
          {maintenance.failed.reason !== null && t(`knowledge.reason.${maintenance.failed.reason}`)}
          {edits && (
            <Button
              className="mt-2 block min-h-9"
              disabled={refuse.isPending}
              aria-label={t("knowledge.state.seenNamed", { name: source.name })}
              onClick={() =>
                refuse.mutate({ source: source.id, state: maintenance.failed?.id ?? "" })
              }
            >
              {t("knowledge.state.seen")}
            </Button>
          )}
        </DialogNote>
      )}
      {edits && unanswered > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px]">
          <span>{t("knowledge.questions", { count: unanswered })}</span>
          <Button
            className="min-h-9"
            aria-label={t("knowledge.answerNamed", { name: source.name })}
            onClick={props.onEdit}
          >
            {t("knowledge.answer", { count: unanswered })}
          </Button>
        </div>
      )}
      <dl className="m-0 mt-2 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-6 gap-y-1.5 text-[13px]">
        {facts
          .filter(([, value]) => value !== null)
          .map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-text-muted text-xs">{label}</dt>
              <dd className="m-0 break-words">{value}</dd>
            </div>
          ))}
      </dl>
      {edits &&
        details.kind === "wiki" &&
        !details.ended &&
        unanswered === 0 &&
        maintenance?.open === null && <ReadSite source={source} />}
      {failed && (
        <DialogNote role="alert" className="mt-3">
          {t("knowledge.error.changed")}
        </DialogNote>
      )}
      {maintenance !== null && maintenance.open !== null && (
        <PreparedState
          currentRef={currentRef}
          source={source}
          open={maintenance.open}
          edits={edits}
          asking={asking?.of === seenAs(maintenance.open) ? asking.what : undefined}
          onAsk={ask}
          onClose={() => setAsking(undefined)}
          onUse={(state) => use.mutate({ source: source.id, state }, decided)}
          onRefuse={(state) => refuse.mutate({ source: source.id, state }, decided)}
          busy={use.isPending || refuse.isPending}
        />
      )}
      {bringing && details.kind === "dictionary" && (
        <DictionaryUploadDialog source={source} onClose={() => setBringing(false)} />
      )}
      {bringing && details.kind === "files" && uploaded !== undefined && (
        <FilesDialog
          source={source}
          limits={uploaded.limits}
          inUse={uploaded.inUse}
          onClose={() => setBringing(false)}
        />
      )}
      {asking?.what === "delete" && (
        <Confirm
          title={t("knowledge.deleteTitle", { name: source.name })}
          text={t(
            details.kind === "dictionary"
              ? "knowledge.dictionary.deleteText"
              : "knowledge.deleteText",
          )}
          action={t("knowledge.delete")}
          error={remove.isError}
          busy={remove.isPending}
          onConfirm={() => remove.mutate(source.id)}
          onClose={() => setAsking(undefined)}
        />
      )}
    </li>
  );
}

/** A prepared state as somebody looked at it: another time of change is another one. */
const seenAs = ({ id, changedAt }: KnowledgeOpenState) => `${id} ${changedAt}`;

/** Where a page was once taken out for good and another text stands now: named before anybody uses the state, because one changed word is enough for that. */
function SamePlaces(props: {
  readonly currentRef: string;
  readonly source: string;
  readonly count: number;
  readonly places: KnowledgeStateResponse["report"]["samePlaces"];
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { count, places } = props;
  const number = new Intl.NumberFormat(locale);
  const more = count - places.length;
  return (
    <DialogNote className="mt-2">
      <p className="m-0">
        {t("knowledge.state.samePlace", { count, number: number.format(count) })}
      </p>
      <ul className="m-0 mt-1 max-h-40 list-disc overflow-y-auto pl-5">
        {places.map(({ key, original }) => (
          <li key={key} className="break-words">
            <Link
              to="/r/$ref/e/knowledge/$source/$page"
              params={{ ref: props.currentRef, source: props.source, page: key }}
              search={{ prepared: true }}
              className={LINK_LOOK}
            >
              {originalText(t, original)}
            </Link>
          </li>
        ))}
        {more > 0 && (
          <li>{t("knowledge.place.more", { count: more, number: number.format(more) })}</li>
        )}
      </ul>
    </DialogNote>
  );
}

/** Who prepared what, what it changes, and the decision. Somebody else's upload can be refused, and not looked into. */
function PreparedState(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
  readonly open: KnowledgeOpenState;
  readonly edits: boolean;
  readonly asking: Question | undefined;
  readonly onAsk: (what: Question, of: string) => void;
  readonly onClose: () => void;
  readonly onUse: (state: KnowledgeStateResponse) => void;
  readonly onRefuse: (state: string) => void;
  readonly busy: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, source, open, edits, asking, busy } = props;
  const seen = seenAs(open);
  const { data: state, isError } = useQuery({
    ...knowledgeStateQuery(source.id, seen),
    enabled: open.visible,
  });
  const by =
    open.preparedKind === "schedule"
      ? t("knowledge.state.schedule")
      : (open.preparedBy ?? t("knowledge.state.someone"));
  const unread = Object.values(state?.report.unread ?? {}).reduce((sum, count) => sum + count, 0);
  const { data: uploaded } = useQuery({
    ...knowledgeFilesQuery(source.id),
    enabled: open.visible && source.details?.kind === "files",
  });
  const files = uploaded?.open ?? undefined;
  useSameAge(source.id, open.changedAt, files?.changedAt);
  const filesQuestion = useFilesQuestion(files);
  const done = open.status !== "filling";
  const isSite = !done && source.details?.kind === "wiki";
  const site = useQuery({ ...siteQuery(source.id), enabled: isSite });
  const isPaused = isSite && site.data?.progress?.status === "paused";
  // Files are corrected until the state is used: it is ready once one is there and none is on its way.
  const isReady =
    done ||
    (files !== undefined &&
      files.counts !== null &&
      files.changedAt === open.changedAt &&
      files.files.some(({ status }) => status === "read" || status === "no-text"));
  const changes = { ...state?.report, ...files?.counts };
  const number = new Intl.NumberFormat(locale);
  return (
    <div
      className="mt-3 rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px]"
      data-knowledge-state={open.status}
    >
      <p className="m-0 font-semibold">
        {t(
          files !== undefined
            ? "knowledge.files.prepared"
            : isPaused
              ? "knowledge.state.paused"
              : `knowledge.state.${open.status}`,
          {
            by,
            date: formatDate(locale, open.since),
          },
        )}
      </p>
      {open.reason !== null && <p className="m-0 mt-1">{t(`knowledge.reason.${open.reason}`)}</p>}
      {!open.visible && <p className="m-0 mt-1">{t("knowledge.state.hidden")}</p>}
      {isSite && <SiteProgress source={source} />}
      {isError && state === undefined && (
        <p className="m-0 mt-1">{t("knowledge.state.loadError")}</p>
      )}
      {state !== undefined && state.dictionary !== null && (
        <DictionaryChanges report={state.dictionary} tables={state.pages} done={done} />
      )}
      {state !== undefined && state.dictionary === null && (
        <p className="m-0 mt-1">
          {/* What is gone is known at the end only. */}
          {t(isReady ? "knowledge.state.report" : "knowledge.state.soFar", {
            pages: number.format(state.pages),
            added: number.format(changes.added ?? 0),
            changed: number.format(changes.changed ?? 0),
            gone: number.format(changes.gone ?? 0),
          })}
          {unread > 0 &&
            ` ${t("knowledge.state.unread", { count: unread, number: number.format(unread) })}`}
          {state.report.removed > 0 &&
            ` ${t("knowledge.state.removed", {
              count: state.report.removed,
              number: number.format(state.report.removed),
            })}`}
        </p>
      )}
      {files !== undefined && edits && (
        <PreparedFiles currentRef={currentRef} source={source.id} open={files} />
      )}
      {state !== undefined && state.report.samePlace > 0 && (
        <SamePlaces
          currentRef={currentRef}
          source={source.id}
          count={state.report.samePlace}
          places={state.report.samePlaces}
        />
      )}
      {state !== undefined && state.pages > 0 && state.dictionary === null && (
        <p className="m-0 mt-1">
          <Link
            to="/r/$ref/e/knowledge/$source"
            params={{ ref: currentRef, source: source.id }}
            search={{ prepared: true }}
            className={LINK_LOOK}
          >
            {t("knowledge.state.look")}
          </Link>
        </p>
      )}
      {edits && (
        <div className="mt-2 flex flex-wrap gap-2">
          {isReady && state !== undefined && (
            <Button className="min-h-9" onClick={() => props.onAsk("use", seen)}>
              {t("knowledge.state.use")}
            </Button>
          )}
          {isSite && <SiteButton source={source} />}
          <Button className="min-h-9" onClick={() => props.onAsk("refuse", seen)}>
            {t("knowledge.state.refuse")}
          </Button>
        </div>
      )}
      {done && state !== undefined && state.dictionary !== null && (
        <DictionaryDetails report={state.dictionary} />
      )}
      {asking === "use" && state !== undefined && (
        <Confirm
          title={t("knowledge.state.use")}
          text={[t("knowledge.state.useText", { name: source.name }), filesQuestion]
            .filter((text) => text !== undefined)
            .join(" ")}
          action={t("knowledge.state.use")}
          busy={busy}
          onConfirm={() => props.onUse(state)}
          onClose={props.onClose}
        >
          <FallingAway names={files?.fallingAway ?? []} />
          <AnswersChange source={source} files={uploaded} />
        </Confirm>
      )}
      {asking === "refuse" && (
        <Confirm
          title={t("knowledge.state.refuse")}
          text={t("knowledge.state.refuseText")}
          action={t("knowledge.state.refuse")}
          busy={busy}
          onConfirm={() => props.onRefuse(open.id)}
          onClose={props.onClose}
        />
      )}
    </div>
  );
}
