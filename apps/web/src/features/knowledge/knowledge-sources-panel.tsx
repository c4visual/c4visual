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
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, isOutcomeUnknown, orUnknown } from "../../lib/api";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { LINK_LOOK } from "../documents/document-look";
import { useFocusAfterCard } from "../reader-reports/report-cards";
import { findElement } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { Confirm } from "./confirm";
import {
  DictionaryChanges,
  DictionaryDetails,
  DictionaryInUse,
  DictionaryUploadDialog,
} from "./dictionary";
import { isToBeReplaced, isUsable } from "./file-state";
import {
  AnswersChange,
  ChangedAnswers,
  ConfirmedFiles,
  changedAnswers,
  FallingAway,
  FilesDialog,
  FormerFiles,
  PreparedFiles,
  useFilesQuestion,
  VersionStays,
} from "./files";
import { ChangeNumbers } from "./knowledge-changes";
import {
  knowledgeFilesQuery,
  knowledgeSourcesQuery,
  knowledgeStateQuery,
  saysOtherAnswers,
  useFileQueue,
  useKnowledgeRights,
  useKnowledgeWrites,
  useOneState,
} from "./knowledge-data";
import { languageName } from "./language-name";
import { NamedPages } from "./named-pages";
import { OriginMark } from "./origin";
import { siteQuery } from "./site-data";
import { ReadSite, SiteButton, SiteProgress } from "./site-reading";
import { HeldUpdate, SiteUpdates, UseWithBasis, updatesQuery } from "./site-updates";
import { SourceDialog } from "./source-dialog";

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
  // The page's own first; those of the system's modules, or of the module's system, after them. The own list of tables is trusted before what others wrote.
  const sources = (data?.sources ?? []).toSorted(
    (a, b) =>
      Number(b.element === element) - Number(a.element === element) ||
      Number(b.details?.kind === "dictionary") - Number(a.details?.kind === "dictionary"),
  );
  const own = sources.filter((source) => source.element === element);
  /** Held here and not in the card: when somebody else deletes the source, what was typed stays to be seen. */
  const [editing, setEditing] = useState<KnowledgeSource | "new">();
  const add = useRef<HTMLButtonElement>(null);
  const others = own.filter(({ details }) => details?.kind !== "dictionary").length;
  const takesDictionary = others === own.length && findElement(model, element)?.kind === "system";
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
      <Part>
        <PanelMessage>{t("knowledge.error.load")}</PanelMessage>
      </Part>
    ) : null;
  if (data === undefined || (sources.length === 0 && !maintains)) return null;
  return (
    <Part
      actions={
        edits && (others < MAX || takesDictionary) ? (
          <Button ref={add} onClick={() => setEditing("new")}>
            {t("knowledge.add")}
          </Button>
        ) : undefined
      }
      focus={focus}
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
              isElsewhere={source.element !== element}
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
          container={data.container === true}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Part>
  );
}

/** The part „Wissensquellen“ of the section „Wissen“. */
function Part(props: {
  readonly actions?: ReactNode;
  readonly focus?: ReturnType<typeof useFocusAfterCard>;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section
      aria-label={t("knowledge.title")}
      data-knowledge-sources=""
      className="min-w-0 border-border border-t print:hidden"
      {...props.focus}
    >
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3">
        <h3 className="m-0 font-semibold text-sm">{t("knowledge.title")}</h3>
        <span className="text-[13px] text-text-3">{t("knowledge.origin.approvedFirst")}</span>
        {props.actions !== undefined && <div className="ml-auto">{props.actions}</div>}
      </div>
      {props.children}
    </section>
  );
}

type Question = "delete" | "use" | "refuse";

function SourceCard(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
  readonly source: KnowledgeSource;
  /** It hangs on a module of this system, or on the system of this module. */
  readonly isElsewhere: boolean;
  readonly edits: boolean;
  /** Whether new content can come in now. */
  readonly container: boolean;
  readonly onEdit: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, source, edits } = props;
  const { details } = source;
  /** The question that is asked, and the prepared state it is about. */
  const [asking, setAsking] = useState<Asking>();
  /** Somebody else decided while the question was open. */
  const [isDecided, setIsDecided] = useState(false);
  /** Nobody knows whether an answer of this person came in: when the state is gone then, it may have been them. */
  const [isUnsure, setIsUnsure] = useState(false);
  const [bringing, setBringing] = useState(false);
  const { remove, use, refuse } = useKnowledgeWrites();
  const queue = useFileQueue(source.id);
  const takesFiles = details?.kind === "files" && edits && props.container;
  const { data: uploaded } = useQuery({ ...knowledgeFilesQuery(source.id), enabled: takesFiles });
  /** Somebody answered a question of the source meanwhile: the same state is asked about once more, with the answers that hold now. */
  const hasOtherAnswers = saysOtherAnswers(use.error);
  const isAskedAgain =
    hasOtherAnswers &&
    asking?.what === "use" &&
    details?.maintenance?.open != null &&
    asking.of === seenAs(details.maintenance.open);
  const isDeciding = use.isPending || refuse.isPending;
  /** An open question says itself what became of it. */
  const failed = asking === undefined && (use.isError || refuse.isError);
  const problem = [use.error, refuse.error].find(
    (error) => error !== null && !isDeciding && !saysOtherAnswers(error),
  );
  /** The list is loaded again by now, so the question may be about something else: say so here, where it stays. */
  const decided = {
    onSettled: (_: unknown, error: Error | null) => {
      if (isOutcomeUnknown(error)) setIsUnsure(true);
      if (error === null || isGone(error)) setAsking(undefined);
    },
    onSuccess: queue.end,
  };
  const ask = (what: Question, open?: KnowledgeOpenState) => {
    use.reset();
    refuse.reset();
    remove.reset();
    setIsDecided(false);
    setIsUnsure(false);
    setAsking(open === undefined ? { what } : { what, state: open.id, of: seenAs(open) });
  };
  if (details === null) return null;
  // Not after a decision of one's own, which closes the question itself.
  if (asking?.of !== undefined && details.maintenance?.open === null && !isDeciding) {
    setAsking(undefined);
    setIsDecided(true);
  }
  // Another one has been prepared since.
  if (isDecided && details.maintenance?.open != null) setIsDecided(false);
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
        <h4 className="m-0 break-words font-semibold text-sm">
          {live !== null && live.pages > 0 ? (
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
        </h4>
        <OriginMark of={details} />
        {props.isElsewhere && <Place {...props} />}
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
        <ConfirmedFiles source={source.id} edits={edits} />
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
      {edits && details.kind === "wiki" && live !== null && (
        <SiteUpdates currentRef={currentRef} source={source} />
      )}
      {(failed || (isDecided && maintenance?.open === null)) && (
        <DialogNote role="alert" className="mt-3">
          {t(isUnsure ? "shell.unknown.page" : "knowledge.error.changed")}
        </DialogNote>
      )}
      {maintenance?.open === null && queue.state.unsent.length > 0 && (
        <DialogNote role="alert" className="mt-3">
          {t("knowledge.files.unsent", { names: queue.state.unsent.join(", ") })}
        </DialogNote>
      )}
      {maintenance !== null && maintenance.open !== null && (
        <PreparedState
          currentRef={currentRef}
          source={source}
          open={maintenance.open}
          edits={edits}
          asking={asking?.of === undefined ? undefined : asking}
          onAsk={ask}
          onClose={() => {
            setAsking(undefined);
            use.reset();
            refuse.reset();
          }}
          problem={problem ? t(orUnknown(problem, "knowledge.files.error.other")) : undefined}
          isAskedAgain={isAskedAgain}
          onUse={(state, basis, seenBasis) =>
            use.mutate({ source: source.id, state, basis, seenBasis }, decided)
          }
          onRefuse={(state) => refuse.mutate({ source: source.id, state }, decided)}
          busy={isDeciding}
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
          error={remove.isError && t(orUnknown(remove.error, "knowledge.error.delete", "list"))}
          busy={remove.isPending}
          onConfirm={() => remove.mutate(source.id)}
          onClose={() => setAsking(undefined)}
        />
      )}
    </li>
  );
}

/** Where a source belongs that is not of the page's own system or module. */
function Place(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
  readonly source: KnowledgeSource;
}) {
  const { t } = useTranslation();
  const place = findElement(props.model, props.source.element);
  if (place === undefined) return <Chip>{t("knowledge.notHere")}</Chip>;
  return (
    <Link
      to="/r/$ref/e/$key"
      params={{ ref: props.currentRef, key: place.key }}
      hash="knowledge"
      className={cn(LINK_LOOK, "text-[13px]")}
    >
      {t(place.kind === "module" ? "knowledge.section.ofModule" : "knowledge.section.ofSystem", {
        name: place.name,
      })}
    </Link>
  );
}

/** How often the page asks whether a finished update has gone live by itself. */
const SETTLING_MS = 3000;

/** `state`: the prepared one it is about, and `of` as the person saw it ({@link seenAs}); without them the question is about the source. */
interface Asking {
  readonly what: Question;
  readonly state?: string;
  readonly of?: string;
}

/** A prepared state as somebody looked at it: another time of change is another one. */
const seenAs = ({ id, changedAt }: KnowledgeOpenState) => `${id} ${changedAt}`;

/** Whether what a question was about is not there any more. After anything else it stays open with what was typed (#1040). */
const isGone = (error: Error | null) =>
  error instanceof ApiRequestError &&
  (error.code === "knowledge_state_changed" || error.code === "not_found");

type UsedBasis = Parameters<ReturnType<typeof useKnowledgeWrites>["use"]["mutate"]>[0]["basis"];

/** Who prepared what, what it changes, and the decision. Somebody else's upload can be refused, and not looked into. */
function PreparedState(props: {
  readonly currentRef: string;
  readonly source: KnowledgeSource;
  readonly open: KnowledgeOpenState;
  readonly edits: boolean;
  readonly asking: Asking | undefined;
  readonly onAsk: (what: Question, open: KnowledgeOpenState) => void;
  readonly onClose: () => void;
  readonly onUse: (
    state: KnowledgeStateResponse,
    basis?: UsedBasis,
    seen?: UsedBasis | null,
  ) => void;
  readonly onRefuse: (state: string) => void;
  /** The answers have changed since the person confirmed the use, so nothing was used. */
  readonly isAskedAgain: boolean;
  /** Why it did not work otherwise. */
  readonly problem: string | undefined;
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
      : open.preparedBy === null
        ? t("knowledge.state.someone")
        : t("knowledge.state.person", { name: open.preparedBy });
  const unread = Object.values(state?.report.unread ?? {}).reduce((sum, count) => sum + count, 0);
  const { data: uploaded, isError: areFilesMissing } = useQuery({
    ...knowledgeFilesQuery(source.id),
    enabled: open.visible && source.details?.kind === "files",
  });
  const files = uploaded?.open ?? undefined;
  const { state: queued } = useFileQueue(source.id, open.id);
  const toBeReplaced = (files?.files ?? []).filter((file) => isToBeReplaced(file, queued));
  const answersQuestion = useFilesQuestion(state, files);
  /** The answers as they stood when the question was opened: a list that is loaded again may bring others below the hand of whoever reads them. */
  const [askedWith, setAskedWith] = useState<KnowledgeStateResponse["answers"]>(null);
  const holding = state?.answers ?? null;
  const hasChanged =
    askedWith !== null &&
    holding !== null &&
    (props.isAskedAgain || changedAnswers(askedWith, holding).length > 0);
  const done = open.status !== "filling";
  const isSite = !done && source.details?.kind === "wiki";
  const site = useQuery({ ...siteQuery(source.id), enabled: isSite });
  const updates = useQuery({
    ...updatesQuery(source.id),
    enabled: done && source.details?.kind === "wiki",
    refetchInterval: ({ state: { data } }) => (data?.settling === true ? SETTLING_MS : false),
  });
  // Not that of another state, as an answer from before would name it.
  const held = [undefined, open.id].includes(updates.data?.open ?? undefined)
    ? updates.data?.held
    : undefined;
  /** All of it is about what the card shows, so the question can say it and what it is sent with is the same. */
  const { isOne, isStuck, reload } = useOneState(source.id, open, {
    state,
    files: files
      ? { id: files.state, changedAt: files.changedAt }
      : // Only a state that is still filled has a list of files.
        // Of somebody else's upload nobody hears that it has some.
        open.visible && uploaded !== undefined && !done
        ? null
        : undefined,
    updates: updates.data?.open,
    isGrowing: !done && (source.details?.kind !== "files" || files?.counts === null),
  });
  // Only then it is known which question comes before the use.
  const isSettling = done && updates.data?.settling === true;
  const isAsked = source.details?.kind !== "wiki" || (updates.data !== undefined && !isSettling);
  const isPaused = isSite && site.data?.progress?.status === "paused";
  // Files are corrected until the state is used: it is ready once one is there and none is on its way.
  const isReady =
    done ||
    (files !== undefined &&
      files.counts !== null &&
      files.changedAt === open.changedAt &&
      files.files.some(isUsable));
  /** Never without the answers it is about, which are sent along as seen. */
  const canAsk =
    isOne && state !== undefined && (state.answers === null || answersQuestion !== undefined);
  /**
   * What the person was asked about is not what would be used or refused now. Whoever refuses a state means all of it, also what has come in since: while a wiki is read that is new every
   * few seconds.
   */
  const isOver =
    asking !== undefined &&
    !busy &&
    (asking.what === "use" ? asking.of !== seen || !isOne : asking.state !== open.id);
  const asked = isOver ? undefined : asking?.what;
  const changes = { ...state?.report, ...files?.counts };
  const number = new Intl.NumberFormat(locale);
  const leftOut = state !== undefined && (
    <>
      {unread > 0 &&
        ` ${t("knowledge.state.unread", { count: unread, number: number.format(unread) })}`}
      {state.report.removed > 0 &&
        ` ${t("knowledge.state.removed", {
          count: state.report.removed,
          number: number.format(state.report.removed),
        })}`}
    </>
  );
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
      {done && <HeldUpdate held={held} />}
      {isSettling && !updates.isError && (
        <p className="m-0 mt-1">{t("knowledge.state.settling")}</p>
      )}
      {((isError && state === undefined) ||
        (areFilesMissing && uploaded === undefined) ||
        (updates.isError && !isAsked)) && (
        <p className="m-0 mt-1">{t("knowledge.state.loadError")}</p>
      )}
      {state !== undefined && state.dictionary !== null && (
        <DictionaryChanges report={state.dictionary} tables={state.pages} done={done} />
      )}
      {state !== undefined &&
        state.dictionary === null &&
        (isReady ? (
          <ChangeNumbers
            of={{
              currentRef,
              source: source.id,
              seen,
              lang: source.details?.language ?? undefined,
            }}
            pages={state.pages}
            counts={{
              added: changes.added ?? 0,
              changed: changes.changed ?? 0,
              gone: changes.gone ?? 0,
            }}
            isCompared={state.live !== null}
          >
            {leftOut}
          </ChangeNumbers>
        ) : (
          <p className="m-0 mt-1">
            {/* What is gone is known at the end only. */}
            {t("knowledge.state.soFar", {
              count: state.pages,
              pages: number.format(state.pages),
              added: number.format(changes.added ?? 0),
              changed: number.format(changes.changed ?? 0),
            })}
            {leftOut}
          </p>
        ))}
      {files !== undefined && edits && (
        <PreparedFiles currentRef={currentRef} source={source.id} open={files} />
      )}
      {state !== undefined && state.report.samePlace > 0 && (
        // Named before anybody uses the state: one changed word is enough for a page to come back.
        <NamedPages
          currentRef={currentRef}
          source={source.id}
          // Of a file only the place is the same; of a wiki it may be the very page, at another address.
          text={
            source.details?.kind === "wiki"
              ? "knowledge.state.samePlaceOfWiki"
              : "knowledge.state.samePlace"
          }
          count={state.report.samePlace}
          pages={state.report.samePlaces}
          more={state.report.samePlace - state.report.samePlaces.length}
          prepared
        />
      )}
      {state !== undefined && state.report.picturesGone > 0 && (
        <NamedPages
          currentRef={currentRef}
          source={source.id}
          text="knowledge.updates.picturesGone"
          count={state.report.picturesGone}
          pages={state.report.picturesGoneFrom}
          more={state.report.picturesGone - state.report.picturesGoneFrom.length}
          prepared
        />
      )}
      {state !== undefined && state.pages > 0 && (done || state.dictionary === null) && (
        <p className="m-0 mt-1">
          <Link
            to="/r/$ref/e/knowledge/$source"
            params={{ ref: currentRef, source: source.id }}
            search={{ prepared: true }}
            className={LINK_LOOK}
          >
            {t(state.dictionary === null ? "knowledge.state.look" : "knowledge.state.lookTables")}
          </Link>
        </p>
      )}
      {edits && toBeReplaced.length > 0 && (
        <p className="m-0 mt-2">
          {t("knowledge.files.toBeReplaced", {
            count: toBeReplaced.length,
            number: number.format(toBeReplaced.length),
            name: toBeReplaced[0]?.name,
          })}
        </p>
      )}
      {edits && isStuck && (
        <DialogNote role="alert" className="mt-2">
          {t("knowledge.state.apart")}
          <Button className="mt-2 block min-h-9" onClick={reload}>
            {t("knowledge.state.loadAgain")}
          </Button>
        </DialogNote>
      )}
      {edits && (
        <div className="mt-2 flex flex-wrap gap-2">
          {isReady && toBeReplaced.length === 0 && canAsk && isAsked && (
            <Button
              className="min-h-9"
              onClick={() => {
                setAskedWith(holding);
                props.onAsk("use", open);
              }}
            >
              {t("knowledge.state.use")}
            </Button>
          )}
          {isSite && <SiteButton source={source} />}
          <Button className="min-h-9" onClick={() => props.onAsk("refuse", open)}>
            {t("knowledge.state.refuse")}
          </Button>
        </div>
      )}
      {done && state !== undefined && state.dictionary !== null && (
        <DictionaryDetails report={state.dictionary} />
      )}
      {isOver && (
        <Confirm
          title={t(`knowledge.state.${asking.what === "use" ? "use" : "refuse"}`)}
          text={t("knowledge.error.changed")}
          onClose={props.onClose}
        />
      )}
      {asked === "use" && state !== undefined && held?.for.includes("licence") && (
        <UseWithBasis
          source={source}
          busy={busy}
          isAskedAgain={props.isAskedAgain}
          problem={props.problem}
          onUse={(basis, seen) => props.onUse(state, basis, seen)}
          onClose={props.onClose}
        >
          <HeldUpdate held={held} />
        </UseWithBasis>
      )}
      {asked === "use" && canAsk && held?.for.includes("licence") !== true && (
        <Confirm
          title={t("knowledge.state.use")}
          text={[t("knowledge.state.useText", { name: source.name }), answersQuestion]
            .filter((text) => text !== undefined)
            .join(" ")}
          action={t("knowledge.state.use")}
          asksAnew={hasChanged}
          error={
            hasChanged && askedWith !== null && holding !== null ? (
              <ChangedAnswers before={askedWith} now={holding} />
            ) : (
              props.problem
            )
          }
          busy={busy}
          onConfirm={() => {
            // From here on these are the ones the person has seen last.
            setAskedWith(holding);
            props.onUse(state);
          }}
          onClose={props.onClose}
        >
          <FormerFiles files={files?.files ?? []} />
          <FallingAway names={files?.fallingAway ?? []} />
          <VersionStays source={source} files={files?.files ?? []} />
          <AnswersChange source={source} answers={state.answers} files={uploaded} />
        </Confirm>
      )}
      {asked === "refuse" && (
        <Confirm
          title={t("knowledge.state.refuse")}
          text={t("knowledge.state.refuseText")}
          error={props.problem}
          action={t("knowledge.state.refuse")}
          busy={busy}
          onConfirm={() => props.onRefuse(open.id)}
          onClose={props.onClose}
        />
      )}
    </div>
  );
}
