/**
 * The date-relative findings of the well-known properties (info, spec §5). The pipeline never reads
 * a clock, so `compile` does not report them: the caller passes the date in (the CLI's `--today`,
 * the web app's current day) and shows them beside the compile's findings.
 */
import { compareDiagnostics, type Diagnostic } from "./diagnostic";
import { type CompanyModel, elementsOfKind, type ModelElement } from "./model";
import {
  daysInMonth,
  isIsoDate,
  monthsBefore,
  PORTFOLIO_CODES,
  portfolioFields,
  type WellKnownPropertyKey,
} from "./portfolio";
import { selectionOf } from "./source";
import { systemsUsedByProcesses } from "./usage";

/**
 * How long before the last day to give notice C4V-VAL-009 appears: time to ask the departments and
 * to get another offer (#784).
 */
const NOTICE_REMINDER_DAYS = 90;

/**
 * The last day to give notice of a contract that ends on `end`: the same day `months` months
 * earlier. A contract that ends with its month is given notice of by the end of a month, too:
 * 2029-06-30 minus 3 is 2029-03-31, not 2029-03-30.
 */
function lastDayForNotice(end: string, months: number): string {
  const day = monthsBefore(end, months);
  const isLast = (date: string) =>
    Number(date.slice(8)) === daysInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
  if (!isLast(end)) return day;
  const month = day.slice(0, 8);
  return `${month}${daysInMonth(Number(day.slice(0, 4)), Number(day.slice(5, 7)))}`;
}

/** The ISO date `days` days before `date` (a valid ISO date). */
function daysBefore(date: string, days: number): string {
  let [year, month, day] = date.split("-").map(Number) as [number, number, number];
  day -= days;
  while (day < 1) {
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
    day += daysInMonth(year, month);
  }
  const pad = (value: number, length: number) => String(value).padStart(length, "0");
  return `${pad(Math.max(year, 0), 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/**
 * The date-relative findings for the reference date `today` (`YYYY-MM-DD`):
 *
 * - C4V-VAL-008 (`system`, `date`): `vendor_support_until` lies before `today` on a system that
 *   processes in use still name (`systemsUsedByProcesses`).
 * - C4V-VAL-009 (`element`, `date`, `months`, `lastDay`, `notice`): from 90 days before the last day
 *   to give notice (`contract_end` minus `notice_period_months`, `lastDayForNotice`) until the contract ends. `notice`
 *   is `open` up to that day and `missed` after it. Off without both keys.
 *
 * Malformed values, and keys whose scale the workspace declares itself, give no finding. Each
 * targets its element at its identifier; sorted with `compareDiagnostics`. Throws a `RangeError`
 * when `today` is no ISO date.
 */
export function portfolioDateFindings(model: CompanyModel, today: string): readonly Diagnostic[] {
  if (!isIsoDate(today)) throw new RangeError(`Not an ISO date (YYYY-MM-DD): ${today}`);
  const findings: Diagnostic[] = [];
  const inUse = systemsUsedByProcesses(model);
  const field = (element: ModelElement, key: WellKnownPropertyKey) =>
    portfolioFields(model, element).find((item) => item.key === key)?.value;
  for (const element of elementsOfKind(model, "system", "asset")) {
    const support = field(element, "vendor_support_until");
    if (support !== undefined && support < today && inUse.has(element.key)) {
      findings.push({
        code: PORTFOLIO_CODES.supportEnded,
        severity: "info",
        params: { system: element.key, date: support },
        target: element.key,
        source: selectionOf(element.provenance),
      });
    }
    const end = field(element, "contract_end");
    const months = Number(field(element, "notice_period_months"));
    if (end === undefined || end < today || !Number.isSafeInteger(months) || months >= 12_000) {
      continue;
    }
    const lastDay = lastDayForNotice(end, months);
    if (daysBefore(lastDay, NOTICE_REMINDER_DAYS) > today) continue;
    findings.push({
      code: PORTFOLIO_CODES.noticePeriod,
      severity: "info",
      params: {
        element: element.key,
        date: end,
        months,
        lastDay,
        notice: today <= lastDay ? "open" : "missed",
      },
      target: element.key,
      source: selectionOf(element.provenance),
    });
  }
  return findings.sort(compareDiagnostics);
}
