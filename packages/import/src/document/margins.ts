import { count, type LostCode, type LostCounts } from "./page";

// Headers and footers are left out, because they say the same on every page. Whoever decides on a file has to know it: marks such as "confidential" stand
// there most often.

/** What a page number consists of beside its number. */
const NUMBERING = /(?<!\p{L})(?:seite|page|blatt|sheet|folie|slide|von|of)(?!\p{L})/giu;
/** Marks for whom a text is meant, German and English. */
const MARK =
  /(?<!\p{L})(?:(?:streng(?:st)?\s+)?vertraulich\p{L}*|confidential(?:ity)?|geheim|secret|intern(?:al|e[mnrs]?)?|restricted|nur\s+f(?:\u00fc|ue)r|nur\s+zu[mr]?|not\s+for\s+distribution)(?!\p{L})/iu;

/** Counts the headers and footers of one page, slide or part of a file, once, however many lines they have. A page number alone is nothing anybody misses. */
export function countMargins(lost: LostCounts, texts: readonly string[]): void {
  const text = texts.join(" ");
  if (!/\p{L}{2,}/u.test(text.replace(NUMBERING, ""))) return;
  const code: LostCode = MARK.test(text) ? "header-marked" : "header-footer";
  count(lost, code);
}
