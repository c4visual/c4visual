/**
 * „Zu erledigen“ (#573): what waits, by kind, each entry with the way to where it is settled; below it the texts nobody of the department has
 * confirmed, as a number, and what waits in the other versions. One component for Mein Bereich and the tab at „Prüfung“.
 */
import {
  ConfirmDocumentParams,
  ROUTES,
  type UnconfirmedPlace,
  WAITING_KINDS,
  type WaitingElsewhere,
  type WaitingEntry,
  type WaitingKind,
  type WaitingResponse,
  type WaitingScope,
} from "@c4visual/api-contract";
import type { CompanyModel, OrgKey } from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi, isOutcomeUnknown } from "../../lib/api";
import { refDisplayName } from "../../lib/refs";
import { useAudience } from "../../preferences/audience-provider";
import { formatDate } from "../account/api-tokens";
import { useIsAdmin } from "../admin/admin-page";
import { refreshStandings } from "../documents/document-standing";
import { seenStanding, seesStanding } from "../documents/seen-standing";
import { HomelessSourceActions } from "../knowledge/homeless-source";
import { formatIsoDate } from "../portfolio/portfolio";
import { When } from "../proposals/proposal-line-text";
import { useFocusAfterCard } from "../reader-reports/report-cards";
import { dslPath, findElement, nameOf } from "../views/text";
import { Chip } from "../views/ui/panel";
import { useWaitingCount, waitingQuery } from "./queries";

type Of<K extends WaitingKind> = Extract<WaitingEntry, { readonly kind: K }>;

/** Entries of a kind shown at once; the rest comes with a click. */
const SHOWN = 5;

export function WaitingPanel(props: {
  readonly currentRef: string;
  readonly scope: WaitingScope;
  readonly model: CompanyModel | undefined;
  /** The version the page shows. */
  readonly commit: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { currentRef, scope } = props;
  const isAdmin = useIsAdmin();
  const waiting = useQuery(waitingQuery(currentRef, scope, props.commit));
  const answer = waiting.data;
  // The number at the sidebar and the weekly mail count every department of the viewer; the page shows one of them.
  const number = useWaitingCount(currentRef);
  const others =
    scope === "experts"
      ? []
      : (number?.departments ?? []).filter(({ department }) => department !== scope);
  const count = answer?.entries.length ?? 0;
  const unread = answer?.unread ?? [];
  const isUnread = unread.some((ref) => ref === currentRef);
  // Else „Nichts wartet.“ and a 0 would say more than anybody knows.
  const isKnown = answer?.complete === true && !isUnread;
  const unreadElsewhere = unread.filter((ref) => ref !== currentRef);
  const title = useRef<HTMLHeadingElement>(null);
  // A click on „Gilt weiterhin“ takes its row along: the focus then goes to the heading, not to the top of the page.
  const focus = useFocusAfterCard(count, () => title.current);
  return (
    <section
      aria-label={t("waiting.title")}
      data-waiting={scope}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
      {...focus}
    >
      <h2 ref={title} tabIndex={-1} className="m-0 font-semibold text-base outline-none">
        {t("waiting.title")}
        {answer !== undefined && (count > 0 || isKnown) && (
          <span className="font-normal text-text-muted"> · {count}</span>
        )}
      </h2>
      {answer === undefined ? (
        waiting.isError ? (
          <Quiet role="alert">{t("waiting.error")}</Quiet>
        ) : (
          <Quiet role="status">{t("waiting.loading")}</Quiet>
        )
      ) : (
        <>
          {count === 0 && isKnown && <Quiet>{t("waiting.empty")}</Quiet>}
          {WAITING_KINDS.map((kind) => {
            const entries = answer.entries.filter((entry) => entry.kind === kind);
            return entries.length === 0 ? null : (
              <Group key={kind} kind={kind} entries={entries} {...props} />
            );
          })}
          {!answer.complete && <Quiet role="status">{t("waiting.checking")}</Quiet>}
          {isUnread && (
            <Quiet role="status">
              {t("waiting.unread.here")}
              {isAdmin && (
                <>
                  {" "}
                  <Trans
                    i18nKey="waiting.unread.support"
                    components={{
                      file: <Link to="/admin/support-file" className="font-semibold" />,
                    }}
                  />
                </>
              )}
            </Quiet>
          )}
          <Unconfirmed {...props} unconfirmed={answer.unconfirmed} />
          {answer.elsewhere.length + others.length + unreadElsewhere.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 border-border border-t p-0 pt-3">
              {others.map((other) => (
                <OtherDepartment
                  key={other.department}
                  {...other}
                  currentRef={currentRef}
                  model={props.model}
                />
              ))}
              {answer.elsewhere.map((there) => (
                <Elsewhere key={there.ref} there={there} scope={scope} />
              ))}
              {unreadElsewhere.length > 0 && (
                <li className="text-[13px] text-text-3" data-unread-elsewhere="">
                  {t("waiting.unread.there", {
                    refs: listOf(i18n.language, unreadElsewhere.map(refDisplayName)),
                  })}
                </li>
              )}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** In Management mode, for a KeyUser of the department: the weekly mail leads here, and the list is not shown in this mode. */
export function WaitingHiddenNote() {
  const { t } = useTranslation();
  const { setAudience } = useAudience();
  return (
    <p
      data-waiting-hidden=""
      className="m-0 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-surface px-5 py-3 text-[13px] text-text-2"
    >
      {t("waiting.hidden.text")}
      <Button className="min-h-9" onClick={() => setAudience("keyuser")}>
        {t("waiting.hidden.switch")}
      </Button>
    </p>
  );
}

function Quiet(props: { readonly role?: "status" | "alert"; readonly children: ReactNode }) {
  return (
    <p role={props.role} className="m-0 text-[13px] text-text-3">
      {props.children}
    </p>
  );
}

function Group(props: {
  readonly kind: WaitingKind;
  readonly entries: readonly WaitingEntry[];
  readonly currentRef: string;
  readonly scope: WaitingScope;
  readonly model: CompanyModel | undefined;
}) {
  const { t } = useTranslation();
  const { kind, entries } = props;
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, SHOWN);
  return (
    <div data-waiting-kind={kind}>
      <h3 className="m-0 mb-1 font-semibold text-[13px] text-text-2">
        {t(
          props.scope === "experts" && (kind === "changed" || kind === "revised")
            ? `waiting.kindOfAny.${kind}`
            : `waiting.kind.${kind}`,
        )}
        <span className="font-normal text-text-muted"> · {entries.length}</span>
      </h3>
      <ul className="m-0 list-none rounded-lg border border-border p-0">
        {shown.map((entry) => (
          <Row key={idOf(entry)} entry={entry} {...props} />
        ))}
      </ul>
      {entries.length > SHOWN && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="mt-1.5 cursor-pointer border-0 bg-transparent p-0 font-semibold text-[13px] text-accent hover:text-accent-hover"
        >
          {all ? t("waiting.fewer") : t("waiting.all", { count: entries.length })}
        </button>
      )}
    </div>
  );
}

function idOf(entry: WaitingEntry): string {
  if ("proposal" in entry) return `${entry.kind} ${entry.proposal}`;
  if ("document" in entry) return `${entry.kind} ${entry.document}`;
  if ("source" in entry) return `${entry.kind} ${entry.source}`;
  return `${entry.at} ${entry.element} ${entry.step ?? ""}`;
}

/** One entry: what it is about, one line that says more, and the way to settle it. */
function Row(props: {
  readonly entry: WaitingEntry;
  readonly currentRef: string;
  readonly scope: WaitingScope;
  readonly model: CompanyModel | undefined;
}) {
  const { entry, currentRef, scope, model } = props;
  // In the list of the Experts each entry says whose it is.
  const department =
    scope !== "experts" || entry.department === null
      ? undefined
      : model === undefined
        ? dslPath(entry.department)
        : nameOf(model, entry.department);
  const shared = { currentRef, model, department };
  switch (entry.kind) {
    case "approval":
      return <ApprovalRow entry={entry} {...shared} experts={scope === "experts"} />;
    case "question":
      return <QuestionRow entry={entry} {...shared} />;
    case "report":
      return <ReportRow entry={entry} {...shared} />;
    case "changed":
      return <ChangedRow entry={entry} {...shared} />;
    case "revised":
      return <RevisedRow entry={entry} {...shared} />;
    case "knowledge":
      return <KnowledgeRow entry={entry} {...shared} />;
    case "update":
      return <UpdateRow entry={entry} {...shared} />;
  }
}

/** Belongs to no version: every one shows it, and it goes to a system of the one that is open. */
function KnowledgeRow({ entry, ...shared }: Shared & { readonly entry: Of<"knowledge"> }) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  return (
    <Line
      name={entry.name}
      department={undefined}
      action={
        <HomelessSourceActions entry={entry} currentRef={shared.currentRef} model={shared.model} />
      }
    >
      {t("waiting.knowledge.gone")}
      {audience === "expert" && (
        <>
          {" · "}
          <span className="font-mono text-xs">{dslPath(entry.element)}</span>
        </>
      )}
    </Line>
  );
}

/** A knowledge source to look after. It is settled on the page of its system, in this version or in one that has it; until that is known the row leads to its pages. */
function UpdateRow({ entry, ...shared }: Shared & { readonly entry: Of<"update"> }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, model } = shared;
  const { source, name, element, version, why, since } = entry;
  const system = model && findElement(model, element);
  const label = (
    <>
      {t("waiting.action.look")}
      <span className="sr-only">: {name}</span>
    </>
  );
  return (
    <Line
      name={name}
      department={undefined}
      action={
        <Button asChild className="min-h-9">
          {version === null ? (
            <Link
              to="/r/$ref/e/knowledge/$source"
              params={{ ref: currentRef, source }}
              search={why === "decide" ? { prepared: true } : {}}
              className="no-underline"
            >
              {label}
            </Link>
          ) : (
            <Link
              to="/r/$ref/e/$key"
              params={{ ref: version, key: element }}
              className="no-underline"
            >
              {label}
            </Link>
          )}
        </Button>
      }
    >
      {system !== undefined && `${system.name} · `}
      {t(`waiting.update.${why}`, { date: formatDate(locale, since) })}
      {version !== null &&
        version !== currentRef &&
        ` · ${t("waiting.update.elsewhere", { ref: version })}`}
    </Line>
  );
}

interface Shared {
  readonly currentRef: string;
  readonly model: CompanyModel | undefined;
  readonly department: string | undefined;
}

function Line(props: {
  readonly name: ReactNode;
  readonly department: string | undefined;
  readonly chip?: ReactNode;
  readonly children: ReactNode;
  readonly action: ReactNode;
  readonly after?: ReactNode;
}) {
  const content = useContentLocale();
  return (
    <li className="flex flex-col gap-1.5 border-border border-t px-3 py-2.5 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56 text-[13px]">
          <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span lang={content} className="min-w-0 break-words font-semibold">
              {props.name}
            </span>
            {props.chip}
          </p>
          <p className="m-0 mt-0.5 break-words text-text-3">
            {props.department !== undefined && (
              <>
                <span lang={content}>{props.department}</span>
                {" · "}
              </>
            )}
            {props.children}
          </p>
        </div>
        {props.action}
      </div>
      {props.after}
    </li>
  );
}

const ACTION = "min-h-9 no-underline";

function ProposalLink(props: {
  readonly currentRef: string;
  readonly number: number;
  readonly title: string;
  readonly primary?: boolean;
  readonly children: string;
}) {
  return (
    <Button asChild className={ACTION} {...(props.primary ? { variant: "primary" as const } : {})}>
      <Link
        to="/r/$ref/review/proposals/$number"
        params={{ ref: props.currentRef, number: String(props.number) }}
        // Several buttons read the same: each says to whom it belongs.
        aria-label={`${props.children}: ${props.title}`}
      >
        {props.children}
      </Link>
    </Button>
  );
}

function ApprovalRow({
  entry,
  experts,
  ...shared
}: Shared & { readonly entry: Of<"approval">; readonly experts: boolean }) {
  const { t } = useTranslation();
  const { conflict, proposal, title } = entry;
  return (
    <Line
      name={title}
      department={shared.department}
      chip={conflict && <Chip tone="warning">{t("waiting.conflict")}</Chip>}
      action={
        <ProposalLink
          currentRef={shared.currentRef}
          number={proposal}
          title={title}
          primary={!conflict}
        >
          {conflict
            ? experts
              ? t("waiting.action.resolve")
              : t("waiting.action.look")
            : t("waiting.action.approve")}
        </ProposalLink>
      }
    >
      {entry.author === null
        ? t("waiting.approval.byUnnamed", { number: proposal })
        : t("waiting.approval.by", { number: proposal, author: entry.author })}
      {" · "}
      <When at={entry.updatedAt} />
      {conflict && (
        <>
          {" · "}
          <span className="text-warning-text">
            {t(
              !experts
                ? "waiting.approval.conflict"
                : entry.byDepartment
                  ? "waiting.approval.conflictDepartment"
                  : "waiting.approval.conflictExperts",
            )}
          </span>
        </>
      )}
    </Line>
  );
}

function QuestionRow({ entry, ...shared }: Shared & { readonly entry: Of<"question"> }) {
  const { t } = useTranslation();
  const { asked, author } = entry;
  return (
    <Line
      name={entry.title}
      department={shared.department}
      action={
        <ProposalLink currentRef={shared.currentRef} number={entry.proposal} title={entry.title}>
          {t("waiting.action.look")}
        </ProposalLink>
      }
    >
      <b className="font-semibold text-text-2">
        {author === null
          ? t("waiting.question.answersUnnamed")
          : t("waiting.question.answers", { author })}
      </b>
      {asked !== null && (
        <>
          {" · "}
          {asked.by === null
            ? t("waiting.question.askedUnnamed")
            : t("waiting.question.asked", { asker: asked.by })}
          {" · "}
          <When at={asked.at} />
        </>
      )}
    </Line>
  );
}

function ReportRow({ entry, ...shared }: Shared & { readonly entry: Of<"report"> }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  // A drawn step may have no name; its id is for Experts only.
  const called = entry.stepName ?? (audience === "expert" ? entry.step : undefined);
  const step =
    entry.step === undefined
      ? undefined
      : called === undefined
        ? t("waiting.report.unnamedStep")
        : t("documents.process.step", { step: called });
  const name = [entry.name, ...(step === undefined ? [] : [step])].join(" · ");
  return (
    <Line
      name={name}
      department={shared.department}
      action={
        <Button asChild className={ACTION}>
          <ReportLink entry={entry} label={`${t("waiting.action.look")}: ${name}`}>
            {t("waiting.action.look")}
          </ReportLink>
        </Button>
      }
    >
      {t("waiting.report.open", {
        count: entry.count,
        date: formatIsoDate(entry.latest, locale),
      })}
      {entry.at !== entry.ref && ` · ${t("waiting.report.inProposal")}`}
      {entry.gone !== null && ` · ${t(`waiting.report.gone.${entry.gone}`)}`}
    </Line>
  );
}

/**
 * To the page that shows the reports of the place. Never with the report in the address (ADR-0052). What is in the version no more
 * has no page: „Anleitungen“ lists its reports.
 */
function ReportLink({
  entry,
  label,
  ...link
}: {
  readonly entry: Of<"report">;
  readonly label: string;
  readonly children: string;
}) {
  const ref = entry.at;
  const shared = { ...link, "aria-label": label };
  if (entry.gone === "element")
    return <Link {...shared} to="/r/$ref/instructions" params={{ ref }} />;
  if (entry.element.startsWith("document:")) {
    return <Link {...shared} to="/r/$ref/e/documents/$key" params={{ ref, key: entry.element }} />;
  }
  if (entry.element.startsWith("process:")) {
    return (
      <Link
        {...shared}
        to="/r/$ref/process/$id"
        params={{ ref, id: dslPath(entry.element) }}
        // The reports stand in the rail, which most browsers have collapsed.
        search={{
          rail: "instructions",
          ...(entry.step === undefined || entry.gone === "step" ? {} : { step: entry.step }),
        }}
      />
    );
  }
  return <Link {...shared} to="/r/$ref/e/$key" params={{ ref, key: entry.element }} />;
}

function DocumentLink(props: {
  readonly currentRef: string;
  readonly entry: Of<"changed" | "revised">;
  readonly children: string;
}) {
  const { currentRef, entry } = props;
  return (
    <Button asChild className={ACTION}>
      <Link
        to="/r/$ref/e/documents/$key"
        params={{ ref: currentRef, key: entry.document }}
        aria-label={`${props.children}: ${entry.name}`}
      >
        {props.children}
      </Link>
    </Button>
  );
}

function ChangedRow({ entry, ...shared }: Shared & { readonly entry: Of<"changed"> }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const date = formatDate(locale, entry.since);
  return (
    <Line
      name={entry.name}
      department={shared.department}
      action={
        <DocumentLink currentRef={shared.currentRef} entry={entry}>
          {t("waiting.action.compare")}
        </DocumentLink>
      }
    >
      {entry.person === null
        ? t("waiting.changed.sinceUnnamed", { date })
        : t("waiting.changed.since", { date, person: entry.person })}
    </Line>
  );
}

function RevisedRow({ entry, ...shared }: Shared & { readonly entry: Of<"revised"> }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const client = useQueryClient();
  const about = entry.department === null ? "system" : "step";
  const { currentRef } = shared;
  // Another text than the one that was read or named here before is no longer confirmed from the list: it looks the same (#1046).
  const { document } = entry;
  const seen = seenStanding(client, currentRef, document);
  const isOther = entry.confirm !== null && seen !== undefined && seen !== entry.confirm;
  const confirm = isOther ? null : entry.confirm;
  useEffect(() => {
    if (confirm !== null) seesStanding(client, currentRef, document, confirm);
  }, [client, currentRef, document, confirm]);
  const click = useMutation({
    mutationFn: (seal: string) =>
      callApi(ROUTES.confirmDocument, {
        params: ConfirmDocumentParams.parse({ ref: currentRef, key: entry.document }),
        body: { confirm: seal },
      }),
    onSettled: () => refreshStandings(client),
  });
  const date = formatDate(locale, entry.since);
  return (
    <Line
      name={entry.name}
      department={shared.department}
      action={
        <span className="flex flex-wrap gap-2">
          <DocumentLink currentRef={currentRef} entry={entry}>
            {t("waiting.action.read")}
          </DocumentLink>
          {confirm !== null && (
            <Button
              className="min-h-9"
              disabled={click.isPending || click.isSuccess}
              aria-label={`${t("documents.standing.confirm")}: ${entry.name}`}
              onClick={() => click.mutate(confirm)}
            >
              {t("documents.standing.confirm")}
            </Button>
          )}
        </span>
      }
      after={
        click.isError && (
          <p role="alert" className="m-0 text-[13px] text-danger-text">
            {t(
              isOutcomeUnknown(click.error)
                ? "shell.unknown.page"
                : click.error instanceof ApiRequestError && click.error.code === "conflict"
                  ? "waiting.revised.outdated"
                  : "documents.standing.failed",
            )}
          </p>
        )
      }
    >
      {entry.person === null
        ? t(`waiting.revised.${about}.byUnnamed`, { date })
        : t(`waiting.revised.${about}.by`, { date, person: entry.person })}
      {(entry.changed || isOther) && (
        <>
          {" · "}
          <span className="text-warning-text">
            {t(entry.changed ? `waiting.revised.${about}.again` : "waiting.revised.other")}
          </span>
        </>
      )}
    </Line>
  );
}

/** Lists shown at once below the number of texts nobody confirmed. */
const PLACES_SHOWN = 6;

const LIST_LABELS = {
  instructions: "waiting.unconfirmed.list.instructions",
  tests: "waiting.unconfirmed.list.tests",
  systems: "waiting.unconfirmed.list.systems",
} as const;

/**
 * The texts taken over that nobody has confirmed: an offer, so a number, with the way to them. The links have no number: „Anleitungen“ filters by
 * list and state, and shows confirmed and approved texts of the same state as well.
 */
function Unconfirmed(props: {
  readonly currentRef: string;
  readonly scope: WaitingScope;
  readonly model: CompanyModel | undefined;
  readonly unconfirmed: WaitingResponse["unconfirmed"];
}) {
  const { t } = useTranslation();
  const { currentRef, scope, model } = props;
  const { count, places } = props.unconfirmed;
  const [all, setAll] = useState(false);
  if (count === 0) return null;
  const links = places.flatMap((place) => [
    ...(place.count > place.changed ? [{ place, state: "taken-over" as const }] : []),
    ...(place.changed > 0 ? [{ place, state: "changed" as const }] : []),
  ]);
  const labelOf = ({ department, list }: UnconfirmedPlace, state: "taken-over" | "changed") => {
    const name = t(LIST_LABELS[list]);
    const about =
      scope !== "experts" || department === null
        ? name
        : `${model === undefined ? dslPath(department) : nameOf(model, department)}: ${name}`;
    return state === "changed"
      ? t(
          list === "systems"
            ? "waiting.unconfirmed.changedSystem"
            : "waiting.unconfirmed.changedStep",
          { list: about },
        )
      : about;
  };
  return (
    <div
      data-unconfirmed={count}
      className="flex flex-col gap-1.5 border-border border-t pt-3 text-[13px] text-text-2"
    >
      <p className="m-0">
        {t(scope === "experts" ? "waiting.unconfirmed.experts" : "waiting.unconfirmed.count", {
          count,
        })}
      </p>
      <p className="m-0 flex flex-wrap gap-x-4 gap-y-1">
        {(all ? links : links.slice(0, PLACES_SHOWN)).map(({ place, state }) => (
          <Link
            key={`${place.department} ${place.list} ${state}`}
            to="/r/$ref/instructions"
            params={{ ref: currentRef }}
            search={{
              ...(place.department === null ? {} : { department: place.department }),
              ...(place.list === "instructions" ? {} : { list: place.list }),
              state,
            }}
            className="font-semibold"
          >
            {labelOf(place, state)}
          </Link>
        ))}
        {links.length > PLACES_SHOWN && (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll(!all)}
            className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-[13px] text-accent hover:text-accent-hover"
          >
            {all ? t("waiting.fewer") : t("waiting.all", { count: links.length })}
          </button>
        )}
      </p>
    </div>
  );
}

/** Another department of the viewer in which something waits. */
function OtherDepartment(props: {
  readonly department: OrgKey;
  readonly count: number;
  readonly currentRef: string;
  readonly model: CompanyModel | undefined;
}) {
  const { department, count, currentRef, model } = props;
  const name = model === undefined ? dslPath(department) : nameOf(model, department);
  return (
    <li className="text-[13px] text-text-2" data-other-department={department}>
      <Trans
        i18nKey="waiting.otherDepartment"
        count={count}
        values={{ name }}
        components={{
          open: (
            <Link
              to="/r/$ref/my-area"
              params={{ ref: currentRef }}
              search={{ department }}
              className="font-semibold"
            />
          ),
        }}
      />
    </li>
  );
}

const listOf = (language: string, parts: readonly string[]) =>
  new Intl.ListFormat(language, { type: "conjunction" }).format(parts);

function Elsewhere(props: { readonly there: WaitingElsewhere; readonly scope: WaitingScope }) {
  const { t, i18n } = useTranslation();
  const { there, scope } = props;
  const parts = [
    ...(there.proposals > 0 ? [t("waiting.elsewhere.proposals", { count: there.proposals })] : []),
    ...(there.reports > 0 ? [t("waiting.elsewhere.reports", { count: there.reports })] : []),
    ...(there.changed > 0
      ? [
          t(scope === "experts" ? "waiting.elsewhere.changedAny" : "waiting.elsewhere.changed", {
            count: there.changed,
          }),
        ]
      : []),
  ];
  const list = listOf(i18n.language, parts);
  const params = { ref: there.ref };
  return (
    <li className="text-[13px] text-text-2" data-elsewhere={there.ref}>
      <Trans
        i18nKey="waiting.elsewhere.line"
        values={{ ref: refDisplayName(there.ref), list }}
        components={{
          open:
            scope === "experts" ? (
              <Link to="/r/$ref/review/waiting" params={params} className="font-semibold" />
            ) : (
              <Link
                to="/r/$ref/my-area"
                params={params}
                search={{ department: scope }}
                className="font-semibold"
              />
            ),
        }}
      />
    </li>
  );
}
