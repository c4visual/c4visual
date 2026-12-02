/**
 * "How long ago", one wording for the whole app: the proposal list, the API token page and the
 * admin pages (audit log, all tokens) read it from here, with the shared `time` section of
 * `ui.json`.
 */

/** What `relativeTime` reads: the i18n key and its params, or a date shown as it is. */
export type RelativeTime =
  | { readonly key: "time.justNow" }
  | {
      readonly key: "time.minutes" | "time.hours" | "time.days";
      readonly count: number;
    }
  | { readonly key: "time.today"; readonly time: string }
  | { readonly key: "time.yesterday" }
  | { readonly key: "date"; readonly date: string };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * When something happened, as the designs write it: "vor 20 Min." within the hour, "vor 2 Std."
 * within three hours, "heute 09:12" earlier today, "gestern", "vor 2 Tagen" within the week,
 * else the date ("3. Nov.", with the year when it is not this year's). Local time of the browser.
 */
export function relativeTime(at: Date, now: Date, locale: string): RelativeTime {
  const elapsed = now.getTime() - at.getTime();
  if (elapsed < MINUTE) return { key: "time.justNow" };
  if (elapsed < HOUR) return { key: "time.minutes", count: Math.floor(elapsed / MINUTE) };
  if (elapsed < 3 * HOUR) {
    return { key: "time.hours", count: Math.floor(elapsed / HOUR) };
  }
  const intl = intlLocale(locale);
  const days = calendarDays(at, now);
  if (days === 0) {
    const time = new Intl.DateTimeFormat(intl, { hour: "2-digit", minute: "2-digit" }).format(at);
    return { key: "time.today", time };
  }
  if (days === 1) return { key: "time.yesterday" };
  if (days < 7) return { key: "time.days", count: days };
  const date = new Intl.DateTimeFormat(intl, {
    day: "numeric",
    month: "short",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(at);
  return { key: "date", date };
}

/** The full date and time, for the `title` of a time. */
export function fullTime(at: Date, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(at);
}

function intlLocale(locale: string): string {
  return locale === "en" ? "en-GB" : "de-DE";
}

/** Whole calendar days from `at` to `now` in local time (0: the same day). */
function calendarDays(at: Date, now: Date): number {
  const start = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end.getTime() - start.getTime()) / (24 * HOUR));
}
