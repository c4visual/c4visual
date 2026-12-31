/**
 * „Automatisch bewerten“ (#398, ADR-0045 update 2026-12-12): an admin schedules the value stream's
 * AI review weekly on a weekday, or turns it off. The server decides who may (admins, session
 * only); the section shows the control to admins only. Below it: from when the next review runs
 * (the weekday's 00:00 UTC, only when main moved since the last review), the last check and its
 * reason, and why the schedule rests (AI off, no key) or mails nobody (mail not set up).
 */
import {
  ROUTES,
  VALUE_STREAM_REPORT_WEEKDAYS,
  type ValueStreamReportSchedule,
} from "@c4visual/api-contract";
import type { ValueStreamKey } from "@c4visual/model";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { callApi, orUnknown } from "../../lib/api";
import { formatDateTime } from "../account/api-tokens";

/** Every value stream's schedule (admins). */
export function valueStreamReportSchedulesQuery() {
  return queryOptions({
    queryKey: ["valueStreamReportSchedules"],
    queryFn: ({ signal }) => callApi(ROUTES.valueStreamReportSchedules, { signal }),
  });
}

type Weekday = (typeof VALUE_STREAM_REPORT_WEEKDAYS)[number];

/** A weekday's text key: 1 Monday … 7 Sunday. */
function weekdayKey(weekday: number): `${Weekday}` {
  return String(Math.min(7, Math.max(1, Math.trunc(weekday)))) as `${Weekday}`;
}

export function ReportScheduleControl(props: { readonly valueStream: ValueStreamKey }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const client = useQueryClient();
  const selectId = useId();
  const statusId = useId();
  const schedules = useQuery(valueStreamReportSchedulesQuery());
  const save = useMutation({
    mutationFn: (weekday: number | null) =>
      callApi(ROUTES.setValueStreamReportSchedule, {
        body: { valueStream: props.valueStream, weekday },
      }),
    // Returned, so the choice stays shown until the read of the saved schedules arrives.
    // Also after an error: it may be saved although its answer got lost.
    onSettled: () => client.invalidateQueries({ queryKey: ["valueStreamReportSchedules"] }),
  });
  if (schedules.data === undefined) return null;
  const schedule: ValueStreamReportSchedule | undefined = schedules.data.schedules.find(
    (entry) => entry.valueStream === props.valueStream,
  );
  const lastRun = schedule?.lastRun ?? null;
  return (
    <div className="flex flex-col gap-1 text-[13px]" data-report-schedule="">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={selectId} className="text-text-2">
          {t("explore.processMap.report.schedule.label")}
        </label>
        <select
          id={selectId}
          className="h-8 cursor-pointer rounded-lg border border-border-input bg-surface px-2 text-[13px] text-text"
          // Never disabled while saving, and showing the choice being saved: arrow keys move
          // through the list without each step snapping back (#422).
          value={
            save.isPending
              ? save.variables === null || save.variables === undefined
                ? "off"
                : String(save.variables)
              : schedule === undefined
                ? "off"
                : String(schedule.weekday)
          }
          aria-describedby={statusId}
          onChange={(event) =>
            save.mutate(event.target.value === "off" ? null : Number(event.target.value))
          }
          data-report-schedule-select=""
        >
          <option value="off">{t("explore.processMap.report.schedule.off")}</option>
          {VALUE_STREAM_REPORT_WEEKDAYS.map((weekday) => (
            <option key={weekday} value={String(weekday)}>
              {t("explore.processMap.report.schedule.weekly", {
                weekday: t(`explore.processMap.report.schedule.weekday.${weekdayKey(weekday)}`),
              })}
            </option>
          ))}
        </select>
      </div>
      <div id={statusId} className="flex flex-col gap-0.5 text-text-3">
        {schedule !== undefined && (
          <p className="m-0" data-report-schedule-next="">
            {t("explore.processMap.report.schedule.next", {
              date: formatDateTime(locale, schedule.nextRunAt),
            })}
          </p>
        )}
        {lastRun !== null && (
          <p className="m-0" data-report-schedule-last={lastRun.outcome}>
            {t("explore.processMap.report.schedule.last", {
              date: formatDateTime(locale, lastRun.at),
              outcome:
                lastRun.reason === null
                  ? t(`explore.processMap.report.schedule.outcome.${lastRun.outcome}`)
                  : t("explore.processMap.report.schedule.outcomeWithReason", {
                      outcome: t(`explore.processMap.report.schedule.outcome.${lastRun.outcome}`),
                      reason: t(`explore.processMap.report.schedule.reason.${lastRun.reason}`),
                    }),
            })}
          </p>
        )}
        {schedule !== undefined && !schedules.data.active && (
          <p className="m-0" data-report-schedule-inactive="">
            {t("explore.processMap.report.schedule.inactive")}
          </p>
        )}
        {schedule !== undefined && !schedules.data.mail && (
          <p className="m-0" data-report-schedule-no-mail="">
            {t("explore.processMap.report.schedule.noMail")}
          </p>
        )}
      </div>
      <div role="status">
        {save.isError && (
          <p className="m-0 text-error-text" data-report-schedule-error="">
            {t(orUnknown(save.error, "explore.processMap.report.schedule.saveError", "page"))}
          </p>
        )}
      </div>
    </div>
  );
}
