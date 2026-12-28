import type { WebAnswer } from "./client";

// Whether a site checks its readers for being human (#662). The reader never tries to pass one: it stops.

/** Traces of a page that is nothing but a check, and how much such a page may say beside it. */
const CHECKS =
  /cf-chl|cf_chl|challenge-form|\banubis_|_incapsula_|px-captcha|captcha-delivery|awswafcookiedomain|ddos-guard/i;
const CHECK_TEXT = 1500;
/** A puzzle that ordinary pages have in a form, too: there it stands beside a text. */
const PUZZLES = /cf-turnstile|g-recaptcha|h-captcha|hcaptcha\.com/i;
/** Less than a sentence or two. */
const NEXT_TO_NOTHING = 120;

/** An answer that says no to a program, whatever it was asked for. */
export function refusesReaders({ status, headers }: WebAnswer): boolean {
  if (status === 401 || status === 403) return true;
  // With a waiting time it is no refusal, only a request to be slower.
  if (status === 429) return waitingTime(headers) === undefined;
  return headers.get("cf-mitigated")?.trim().toLowerCase() === "challenge";
}

/** Whether the page has a script or a puzzle where its content should be. `text`: what was read of it. */
export function isPuzzle(html: string, text: string): boolean {
  const size = text.trim().length;
  if (size >= CHECK_TEXT) return false;
  const start = html.slice(0, 512 * 1024);
  if (CHECKS.test(start)) return true;
  if (size >= NEXT_TO_NOTHING) return false;
  return PUZZLES.test(start) || (/<script[\s>]/i.test(start) && asksForScript(start.toLowerCase()));
}

/** Step by step and never back, since a page can be made of thousands of these that never end. */
function asksForScript(html: string): boolean {
  for (let at = html.indexOf("<noscript"); at >= 0; at = html.indexOf("<noscript", at)) {
    const end = html.indexOf("</noscript", at);
    if (
      /java\s?script|enable js/.test(html.slice(at, end < 0 ? at + 5000 : Math.min(end, at + 5000)))
    )
      return true;
    if (end < 0) return false;
    at = end;
  }
  return false;
}

/** Milliseconds a site asks to wait, by seconds or by a time. */
export function waitingTime(
  headers: ReadonlyMap<string, string>,
  now: () => number = Date.now,
): number | undefined {
  const value = headers.get("retry-after")?.trim();
  if (value === undefined || value === "") return undefined;
  if (/^\d{1,9}$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now());
}
