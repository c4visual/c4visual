/** Dates of the model in the UI language. No React and no texts: the working-copy worker loads it, too. */

/** The Intl locale of a UI language, as the app's dates use it. */
export function intlLocale(locale: string): string {
  return locale === "en" ? "en-GB" : "de-DE";
}

/** `2028-12-31` in the locale's medium date format: "31.12.2028", "31 Dec 2028". */
export function formatIsoDate(iso: string, locale: string): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}
