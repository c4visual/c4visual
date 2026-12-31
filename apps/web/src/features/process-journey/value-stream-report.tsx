/**
 * The AI review report of a value stream (#397, ADR-0045), in the maturity panel: „KI-Bewertung
 * erstellen“ (Experts and admins, the server decides), the newest report or an earlier one with its
 * overall comment, strengths, weaknesses and ideas, each point with its dimension, severity and the
 * elements it names, the commit of `main` it judged („veraltet“ once `main` moved) and the list of
 * the stream's reports with their scores. Points are plain text, never HTML. A weakness or idea
 * that names a process offers „Interview zu diesem Prozess“ (the invite dialog of #400) and says
 * when one was started after the report. An idea offers „Als Vorschlag entwerfen“ (#399,
 * `value-stream-idea-draft.tsx`) and shows the proposal made from it with its state.
 */
import {
  AiBudgetExhaustedDetails,
  AiReportFailedDetails,
  AiUnavailableDetails,
  type CreateValueStreamReportResponse,
  ROUTES,
  roleAllows,
  VALUE_STREAM_REPORT_SECTIONS,
  type ValueStreamReport,
  type ValueStreamReportPoint,
  type ValueStreamReportsResponse,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type ElementKey,
  isArchivedProcess,
  type OrgKey,
  type ProcessKey,
  type ValueStreamKey,
} from "@c4visual/model";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { SparklesIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi, isOutcomeUnknown, useSession } from "../../lib/api";
import { formatDate, formatDateTime } from "../account/api-tokens";
import { processInterviewSearch } from "../interviews/invite-link";
import { dslPath, nameOf } from "../views/text";
import { formatScore } from "./maturity";
import { ReportScheduleControl } from "./report-schedule";
import { ScoreTrend } from "./score-trend";
import { budgetSentText, IdeaDraft, IdeaProposal } from "./value-stream-idea-draft";

/** The reports of one value stream: the newest whole, the list, `main`'s commit, the start state. */
export function valueStreamReportsQuery(valueStream: ValueStreamKey) {
  return queryOptions({
    queryKey: ["valueStreamReports", valueStream],
    queryFn: ({ signal }) => callApi(ROUTES.valueStreamReports, { query: { valueStream }, signal }),
  });
}

/** One earlier report by its id. */
function valueStreamReportQuery(id: string) {
  return queryOptions({
    queryKey: ["valueStreamReport", id],
    queryFn: ({ signal }) => callApi(ROUTES.valueStreamReport, { params: { id }, signal }),
  });
}

/** Why the button is disabled, as the text key's last part; `undefined`: it is enabled. */
export function startBlock(
  start: ValueStreamReportsResponse["start"],
): "disabled" | "missing_key" | "report" | "report_month" | "month" | undefined {
  if (start.availability !== "available") return start.availability;
  return start.blocked ?? undefined;
}

/** The text key of a failed „KI-Bewertung erstellen“, by the API's error code and details. */
export type ReportErrorText =
  | { readonly key: "unavailable"; readonly reason: AiUnavailableDetails["availability"] }
  | {
      readonly key: "budget";
      readonly reason: AiBudgetExhaustedDetails["scope"];
      /** Refused after the token count: the context did go to the provider (#423). */
      readonly sent: boolean;
    }
  | { readonly key: "reportFailed"; readonly reason: AiReportFailedDetails["reason"] }
  | { readonly key: "noStream" | "unknown" | "failed" };

export function reportErrorText(error: unknown): ReportErrorText {
  if (!(error instanceof ApiRequestError)) return { key: "failed" };
  if (isOutcomeUnknown(error)) return { key: "unknown" };
  switch (error.code) {
    case "ai_unavailable": {
      const details = AiUnavailableDetails.safeParse(error.details);
      return {
        key: "unavailable",
        reason: details.success ? details.data.availability : "disabled",
      };
    }
    case "ai_budget_exhausted": {
      const details = AiBudgetExhaustedDetails.safeParse(error.details);
      return {
        key: "budget",
        reason: details.success ? details.data.scope : "report",
        sent: details.success && details.data.sent === true,
      };
    }
    case "ai_report_failed": {
      const details = AiReportFailedDetails.safeParse(error.details);
      return { key: "reportFailed", reason: details.success ? details.data.reason : "provider" };
    }
    case "element_not_found":
      return { key: "noStream" };
    default:
      return { key: "failed" };
  }
}

/** What a cut context left out, in the order the panel names it (#423). */
const CUT_PARTS = ["processes", "processesWithStepsCut", "findings", "measures"] as const;

/** The text of a failed start. */
function errorMessage(t: TFunction, failure: ReportErrorText): string {
  switch (failure.key) {
    case "unavailable":
      return t(`explore.processMap.report.error.unavailable.${failure.reason}`);
    case "budget":
      return `${t(`explore.processMap.report.error.budget.${failure.reason}`)} ${budgetSentText(t, failure.sent)}`;
    case "reportFailed":
      return t(`explore.processMap.report.error.reportFailed.${failure.reason}`);
    case "unknown":
      return t("shell.unknown.page");
    default:
      return t(`explore.processMap.report.error.${failure.key}`);
  }
}

export function ValueStreamReviewSection(props: {
  readonly model: CompanyModel;
  readonly valueStream: ValueStreamKey;
  readonly currentRef: string;
  /** KeyUser and Expert: the list of earlier reports and the interview links. */
  readonly details: boolean;
  /** Expert: element keys beside their names. */
  readonly technical: boolean;
  /** The report the address names (`?report=`, the link of an AI proposal's description). */
  readonly report?: string | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { data: session } = useSession();
  const client = useQueryClient();
  const reports = useQuery(valueStreamReportsQuery(props.valueStream));
  const [chosen, setChosen] = useState<string | undefined>(props.report);
  const latestId = reports.data?.latest?.id;
  const earlier = useQuery({
    ...valueStreamReportQuery(chosen ?? ""),
    enabled: chosen !== undefined && chosen !== latestId,
  });
  const create = useMutation({
    mutationFn: () =>
      callApi(ROUTES.createValueStreamReport, {
        body: { valueStream: props.valueStream, locale },
      }),
    onSuccess: (answer: CreateValueStreamReportResponse) => {
      // The answer is the report to show: a cached one of this locale and model need not be the
      // stream's newest, which may be another locale's (#422).
      setChosen(answer.report.id);
      client.setQueryData(["valueStreamReport", answer.report.id], answer.report);
      void client.invalidateQueries({ queryKey: ["valueStreamReports", props.valueStream] });
    },
    // A proxy's timeout (504) can end the request while the server still finishes and stores
    // the review: the list reloads, so a finished report shows without a reload (#430).
    onError: () => {
      void client.invalidateQueries({ queryKey: ["valueStreamReports", props.valueStream] });
    },
  });
  const canStart =
    session !== undefined &&
    session.visitor !== true &&
    roleAllows(ROUTES.createValueStreamReport.role, session.role);
  const canSchedule =
    session !== undefined &&
    session.visitor !== true &&
    roleAllows(ROUTES.setValueStreamReportSchedule.role, session.role);
  // Only an Expert's or admin's edit entries, never in Management mode (#422).
  const actions = canStart && props.details;
  const data = reports.data;
  const block = data === undefined ? undefined : startBlock(data.start);
  const byId = chosen !== undefined && chosen !== latestId;
  // A report of another value stream (an old address) is not this stream's: the newest instead.
  const chosenReport =
    earlier.data !== undefined && earlier.data.valueStream === props.valueStream
      ? earlier.data
      : undefined;
  // A report the address names that cannot be loaded says so, with the newest beside it (#422).
  const chosenFailed =
    byId && (earlier.isError || (earlier.data !== undefined && chosenReport === undefined));
  const shown: ValueStreamReport | null | undefined =
    !byId || chosenFailed ? data?.latest : chosenReport;
  const failure = create.isError ? reportErrorText(create.error) : undefined;
  return (
    <section
      aria-labelledby={`${props.valueStream}-report`}
      className="flex flex-col gap-2 border-border border-t pt-3"
      data-value-stream-report=""
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h4 id={`${props.valueStream}-report`} className="m-0 font-semibold text-[14px]">
          {t("explore.processMap.report.title")}
        </h4>
        <span className="flex-1" />
        {canStart && data !== undefined && (
          <Button
            onClick={() => create.mutate()}
            disabled={block !== undefined || create.isPending}
            aria-describedby={block === undefined ? undefined : `${props.valueStream}-report-block`}
            data-report-start=""
          >
            <SparklesIcon aria-hidden="true" className="size-4" />
            {t(
              create.isPending
                ? "explore.processMap.report.running"
                : "explore.processMap.report.start",
            )}
          </Button>
        )}
      </div>
      <p className="m-0 max-w-[720px] text-[13px] text-text-3">
        {t("explore.processMap.report.intro")}
        {props.currentRef !== "main" && ` ${t("explore.processMap.report.judgesMain")}`}
      </p>
      {canSchedule && <ReportScheduleControl valueStream={props.valueStream} />}
      {canStart && block !== undefined && (
        <p
          id={`${props.valueStream}-report-block`}
          className="m-0 text-[13px] text-text-2"
          data-report-block={block}
        >
          {t(`explore.processMap.report.blocked.${block}`)}
        </p>
      )}
      <div role="status" className="text-[13px]">
        {create.isPending && (
          <p className="m-0 text-text-2" data-report-progress="">
            {t("explore.processMap.report.progress")}
          </p>
        )}
        {failure !== undefined && !create.isPending && (
          <p className="m-0 text-error-text" data-report-error={failure.key}>
            {errorMessage(t, failure)}
          </p>
        )}
      </div>
      {reports.isPending && (
        <p className="m-0 text-[13px] text-text-3">{t("explore.processMap.report.loading")}</p>
      )}
      {reports.isError && (
        <p className="m-0 text-[13px] text-text-3">{t("explore.processMap.report.loadError")}</p>
      )}
      {data !== undefined && data.latest === null && (
        <p className="m-0 text-[13px] text-text-3" data-report-none="">
          {t("explore.processMap.report.none")}
        </p>
      )}
      {chosenFailed && (
        <p className="m-0 text-[13px] text-text-2" data-report-not-found="">
          {t("explore.processMap.report.notFound")}
        </p>
      )}
      {shown != null && (
        <ReportView
          // Every idea's draft state belongs to its report: another report starts afresh (#422).
          key={shown.id}
          model={props.model}
          report={shown}
          // Unknown until the list says which commit main is on (#422).
          stale={data !== undefined && data.mainCommit !== shown.commit}
          currentRef={props.currentRef}
          details={props.details}
          technical={props.technical}
          interviews={actions && session?.aiAvailable === true}
          drafts={actions}
          blocked={block !== undefined}
        />
      )}
      {byId && earlier.isPending && (
        <p className="m-0 text-[13px] text-text-3">{t("explore.processMap.report.loading")}</p>
      )}
      {data !== undefined && <ScoreTrend reports={data.reports} />}
      {props.details && data !== undefined && data.reports.length > 1 && (
        <details className="text-[13px]" data-report-list="">
          <summary className="cursor-pointer text-text-2">
            {t("explore.processMap.report.earlier", { count: data.reports.length })}
          </summary>
          <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0 pl-4">
            {data.reports.map((report) => {
              const current = (shown?.id ?? latestId) === report.id;
              return (
                <li key={report.id}>
                  <button
                    type="button"
                    className="cursor-pointer text-left text-accent underline-offset-2 hover:text-accent-hover hover:underline aria-[current=true]:font-semibold"
                    aria-current={current ? true : undefined}
                    onClick={() => setChosen(report.id)}
                    data-report-choice={report.id}
                  >
                    {t("explore.processMap.report.listItem", {
                      date: formatDateTime(locale, report.createdAt),
                      commit: report.commit.slice(0, 7),
                      score:
                        report.score === null
                          ? t("explore.processMap.report.noScore")
                          : formatScore(report.score, locale),
                      author:
                        report.author.kind === "schedule"
                          ? t("explore.processMap.report.bySchedule")
                          : (report.author.name ?? t("explore.processMap.report.unknownAuthor")),
                    })}
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

/** One report: what it judged, the overall comment and the three sections. */
function ReportView(props: {
  readonly model: CompanyModel;
  readonly report: ValueStreamReport;
  readonly stale: boolean;
  readonly currentRef: string;
  readonly details: boolean;
  readonly technical: boolean;
  /** Experts and admins: „Interview zu diesem Prozess“ on weaknesses and ideas. */
  readonly interviews: boolean;
  /** Experts and admins outside Management mode: „Als Vorschlag entwerfen“ on ideas (#399). */
  readonly drafts: boolean;
  /** A new AI call cannot start now (AI off, no key, a limit). */
  readonly blocked: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const { report } = props;
  return (
    <article className="flex flex-col gap-2" data-report={report.id}>
      <p className="m-0 flex flex-wrap items-center gap-x-2 text-[13px] text-text-2">
        <span>
          {t("explore.processMap.report.judged", {
            date: formatDateTime(locale, report.createdAt),
            commit: report.commit.slice(0, 7),
          })}
        </span>
        {report.score !== null && (
          <span>
            {t("explore.processMap.report.scoreThen", { score: formatScore(report.score, locale) })}
          </span>
        )}
        {props.stale && (
          <span
            className="rounded-full border border-border px-2 text-[12px] text-text-2"
            data-report-stale=""
          >
            {t("explore.processMap.report.stale")}
          </span>
        )}
      </p>
      {report.cut !== undefined && (
        <p className="m-0 text-[13px] text-text-2" data-report-cut="">
          {t("explore.processMap.report.cut.title")}{" "}
          {CUT_PARTS.flatMap((part) => {
            const count = report.cut?.[part];
            return count === undefined
              ? []
              : [t(`explore.processMap.report.cut.${part}`, { count })];
          }).join(", ")}
        </p>
      )}
      {report.overall !== "" && (
        <p className="m-0 max-w-[720px] whitespace-pre-line text-[14px]" lang={report.locale}>
          {report.overall}
        </p>
      )}
      {VALUE_STREAM_REPORT_SECTIONS.map((section) =>
        report[section].length === 0 ? null : (
          <div key={section} className="flex flex-col gap-1" data-report-section={section}>
            <h5 className="m-0 font-semibold text-[13px]">
              {t(`explore.processMap.report.section.${section}`)}
            </h5>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {report[section].map((point, index) => (
                <PointItem
                  // Points are a fixed list: the position tells two equal texts apart.
                  // biome-ignore lint/suspicious/noArrayIndexKey: a report's points never move.
                  key={index}
                  model={props.model}
                  point={point}
                  locale={report.locale}
                  content={content}
                  currentRef={props.currentRef}
                  technical={props.technical}
                  interviewLinks={props.interviews && section !== "strengths"}
                  interviews={report.interviews}
                  draft={
                    section === "ideas"
                      ? {
                          reportId: report.id,
                          valueStream: report.valueStream,
                          idea: index,
                          state: report.drafts.find((entry) => entry.idea === index),
                          blocked: props.blocked,
                          // Every reader sees an idea's proposal and its state (#422).
                          actions: props.drafts,
                        }
                      : undefined
                  }
                />
              ))}
            </ul>
          </div>
        ),
      )}
    </article>
  );
}

/** One point: its text, dimension and severity, the elements it names and what else it affects. */
function PointItem(props: {
  readonly model: CompanyModel;
  readonly point: ValueStreamReportPoint;
  readonly locale: string;
  readonly content: string;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly interviewLinks: boolean;
  readonly interviews: ValueStreamReport["interviews"];
  /** An idea's proposal; its draft actions for Experts and admins (`actions`). */
  readonly draft?:
    | {
        readonly reportId: string;
        readonly valueStream: string;
        readonly idea: number;
        readonly state: ValueStreamReport["drafts"][number] | undefined;
        readonly blocked: boolean;
        readonly actions: boolean;
      }
    | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { point, model } = props;
  const processes = props.interviewLinks
    ? point.refs.flatMap((key) => {
        const element = model.elements[key as ProcessKey];
        // An archived process cannot be invited to (#426).
        return element?.kind === "process" && !isArchivedProcess(model, element)
          ? [{ key: element.key, department: element.department as OrgKey }]
          : [];
      })
    : [];
  return (
    <li className="flex flex-col gap-0.5 text-[13px]" data-report-point={point.severity}>
      <span className="text-[14px]" lang={props.locale}>
        {point.text}
      </span>
      <span className="text-text-3">
        {t(`explore.processMap.maturity.dimension.${point.dimension}`)}
        {" · "}
        {t(`explore.processMap.report.severity.${point.severity}`)}
        {" · "}
        {point.refs.map((key, index) => (
          <span key={key}>
            {index > 0 && ", "}
            <RefName
              model={model}
              element={key}
              currentRef={props.currentRef}
              content={props.content}
            />
            {props.technical && (
              <code className="ml-1 font-mono text-[12px] text-text-muted">{key}</code>
            )}
          </span>
        ))}
      </span>
      {point.alsoAffects !== undefined && point.alsoAffects.length > 0 && (
        <span className="text-text-2" data-report-also-affects="">
          {t("explore.processMap.report.alsoAffects", {
            streams: point.alsoAffects.map((key) => nameOf(model, key)).join(", "),
          })}
        </span>
      )}
      {processes.map((process) => {
        const started = props.interviews.find((entry) => entry.process === process.key);
        return (
          <span key={process.key} className="flex flex-wrap gap-x-2">
            <Link
              to="/r/$ref/review/interviews"
              params={{ ref: "main" }}
              search={processInterviewSearch(process.key, process.department)}
              data-report-interview={process.key}
            >
              {t("explore.processMap.report.interview", { process: nameOf(model, process.key) })}
            </Link>
            {started !== undefined && (
              <span className="text-text-3" data-report-interview-started={process.key}>
                {t("explore.processMap.report.interviewStarted", {
                  date: formatDate(locale, started.startedAt),
                })}
              </span>
            )}
          </span>
        );
      })}
      {props.draft !== undefined && !props.draft.actions && (
        <IdeaProposal proposal={props.draft.state?.proposal ?? null} />
      )}
      {props.draft?.actions === true && (
        <IdeaDraft
          model={model}
          reportId={props.draft.reportId}
          valueStream={props.draft.valueStream}
          idea={props.draft.idea}
          state={props.draft.state}
          blocked={props.draft.blocked}
        />
      )}
    </li>
  );
}

/** An element's name, linked to its page; a key the model no longer has as plain text. */
function RefName(props: {
  readonly model: CompanyModel;
  readonly element: ElementKey;
  readonly currentRef: string;
  readonly content: string;
}) {
  const name = nameOf(props.model, props.element);
  if (props.model.elements[props.element] === undefined) {
    return <span lang={props.content}>{name}</span>;
  }
  if (props.element.startsWith("process:")) {
    return (
      <Link
        to="/r/$ref/process/$id"
        params={{ ref: props.currentRef, id: dslPath(props.element) }}
        lang={props.content}
      >
        {name}
      </Link>
    );
  }
  return (
    <Link
      to="/r/$ref/e/$key"
      params={{ ref: props.currentRef, key: props.element }}
      lang={props.content}
    >
      {name}
    </Link>
  );
}
