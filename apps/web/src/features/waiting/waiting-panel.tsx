/**
 * „Zu erledigen“ (#573): what waits, by kind, each entry with the way to where it is settled; below it the texts nobody of the department has
 * confirmed, as a number, and what waits in the other versions. One component for Mein Bereich and the tab at „Prüfung“.
 */
import {
  ConfirmDocumentParams,
  ROUTES,
  WAITING_KINDS,
  type WaitingElsewhere,
  type WaitingEntry,
  type WaitingKind,
  type WaitingResponse,
  type WaitingScope,
} from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi } from "../../lib/api";
import { refDisplayName } from "../../lib/refs";
import { refreshStandings } from "../documents/document-standing";
import { formatIsoDate } from "../portfolio/portfolio";
import { When } from "../proposals/proposal-line-text";
import { useFocusAfterCard } from "../reader-reports/report-cards";
import { dslPath, findElement, nameOf } from "../views/text";
import { Chip } from "../views/ui/panel";
import { waitingQuery } from "./queries";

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
  const { t } = useTranslation();
  const { currentRef, scope } = props;
  const waiting = useQuery(waitingQuery(currentRef, scope, props.commit));
  const answer = waiting.data;
  const count = answer?.entries.length ?? 0;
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
        {answer !== undefined && <span className="font-normal text-text-muted"> · {count}</span>}
      </h2>
      {answer === undefined ? (
        waiting.isError ? (
          <Quiet role="alert">{t("waiting.error")}</Quiet>
        ) : (
          <Quiet role="status">{t("waiting.loading")}</Quiet>
        )
      ) : (
        <>
          {count === 0 && answer.complete && <Quiet>{t("waiting.empty")}</Quiet>}
          {WAITING_KINDS.map((kind) => {
            const entries = answer.entries.filter((entry) => entry.kind === kind);
            return entries.length === 0 ? null : (
              <Group key={kind} kind={kind} entries={entries} {...props} />
            );
          })}
          {!answer.complete && <Quiet role="status">{t("waiting.checking")}</Quiet>}
          <Unconfirmed {...props} unconfirmed={answer.unconfirmed} />
          {answer.elsewhere.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 border-border border-t p-0 pt-3">
              {answer.elsewhere.map((there) => (
                <Elsewhere key={there.ref} there={there} scope={scope} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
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
        {t(`waiting.kind.${kind}`)}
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
  }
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
            {t(experts ? "waiting.approval.conflictExperts" : "waiting.approval.conflict")}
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

function ReportRow({ entry, model, ...shared }: Shared & { readonly entry: Of<"report"> }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const step =
    entry.step === undefined
      ? undefined
      : t("documents.process.step", { step: entry.stepName ?? entry.step });
  const name = [entry.name, ...(step === undefined ? [] : [step])].join(" · ");
  return (
    <Line
      name={name}
      department={shared.department}
      action={
        <Button asChild className={ACTION}>
          <ReportLink entry={entry} model={model} label={`${t("waiting.action.look")}: ${name}`}>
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
      {entry.gone && ` · ${t("waiting.report.gone")}`}
    </Line>
  );
}

/**
 * To the page that shows the reports of the place. Never with the report in the address (ADR-0052). What is in the version no more
 * has no page: „Anleitungen“ lists its reports.
 */
function ReportLink({
  entry,
  model,
  label,
  ...link
}: {
  readonly entry: Of<"report">;
  readonly model: CompanyModel | undefined;
  readonly label: string;
  readonly children: string;
}) {
  const ref = entry.at;
  const shared = { ...link, "aria-label": label };
  // The model is the one of the list's version: of a proposal's own elements it may know nothing.
  const element = model === undefined ? undefined : findElement(model, entry.element);
  if (entry.gone && element === undefined)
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
        search={entry.step === undefined || entry.gone ? {} : { step: entry.step }}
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
  const date = formatIsoDate(entry.since.slice(0, 10), locale);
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
  const { confirm } = entry;
  const { currentRef } = shared;
  const click = useMutation({
    mutationFn: (seal: string) =>
      callApi(ROUTES.confirmDocument, {
        params: ConfirmDocumentParams.parse({ ref: currentRef, key: entry.document }),
        body: { confirm: seal },
      }),
    onSettled: () => refreshStandings(client),
  });
  const date = formatIsoDate(entry.since.slice(0, 10), locale);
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
              click.error instanceof ApiRequestError && click.error.code === "conflict"
                ? "waiting.revised.outdated"
                : "documents.standing.failed",
            )}
          </p>
        )
      }
    >
      {entry.person === null
        ? t("waiting.revised.byUnnamed", { date })
        : t("waiting.revised.by", { date, person: entry.person })}
    </Line>
  );
}

/** The texts taken over that nobody has confirmed: an offer, so a number with the way to them. */
function Unconfirmed(props: {
  readonly currentRef: string;
  readonly scope: WaitingScope;
  readonly unconfirmed: WaitingResponse["unconfirmed"];
}) {
  const { t } = useTranslation();
  const { currentRef, scope } = props;
  const { count, changed } = props.unconfirmed;
  if (count === 0) return null;
  const department = scope === "experts" ? {} : { department: scope };
  return (
    <p
      data-unconfirmed={count}
      className="m-0 flex flex-wrap gap-x-3 gap-y-1 border-border border-t pt-3 text-[13px] text-text-2"
    >
      <span>
        {t(scope === "experts" ? "waiting.unconfirmed.experts" : "waiting.unconfirmed.count", {
          count,
        })}
      </span>
      {count > changed && (
        <Link
          to="/r/$ref/instructions"
          params={{ ref: currentRef }}
          search={{ ...department, state: "taken-over" }}
          className="font-semibold"
        >
          {t("waiting.unconfirmed.show")}
        </Link>
      )}
      {changed > 0 && (
        <Link
          to="/r/$ref/instructions"
          params={{ ref: currentRef }}
          search={{ ...department, state: "changed" }}
          className="font-semibold"
        >
          {t("waiting.unconfirmed.changed", { count: changed })}
        </Link>
      )}
    </p>
  );
}

function Elsewhere(props: { readonly there: WaitingElsewhere; readonly scope: WaitingScope }) {
  const { t, i18n } = useTranslation();
  const { there, scope } = props;
  const parts = [
    ...(there.proposals > 0 ? [t("waiting.elsewhere.proposals", { count: there.proposals })] : []),
    ...(there.reports > 0 ? [t("waiting.elsewhere.reports", { count: there.reports })] : []),
    ...(there.changed > 0 ? [t("waiting.elsewhere.changed", { count: there.changed })] : []),
  ];
  const list = new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(parts);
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
