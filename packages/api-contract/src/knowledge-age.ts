import type { KnowledgePage, KnowledgeSourceFacts } from "./knowledge";

// How old a page of a knowledge source is (ADR-0053 §7, #663), decided once for the page, a hit of the search and an AI client. The words stand in
// `packages/i18n` (`ui:knowledge.date`), one text for each of these; never „Stand“, since an old manual brought in today is not of today.

type Dated = Pick<KnowledgePage, "date" | "readAt">;
type Kind = KnowledgeSourceFacts["kind"];

/** Months after which a page may be out of date, unless its source says otherwise. */
export const KNOWLEDGE_OUTDATED_MONTHS = 12;

/**
 * What is said of a page's day. Of a file its edition, or that nobody knows it, and when it was brought in; of a wiki when it was last read or found
 * unchanged, and the day the original names for itself.
 */
export function knowledgeDateWords(
  kind: Kind,
  { date }: Pick<Dated, "date">,
): "edition" | "editionUnknown" | "lastRead" | "lastReadOf" {
  if (kind === "files") return date === null ? "editionUnknown" : "edition";
  return date === null ? "lastRead" : "lastReadOf";
}

/**
 * Whether a page reads „möglicherweise veraltet“: a file counts from its edition, else from the day it was brought in, so a manual of 2014 is marked
 * at once; a page of a wiki from the day it was last read or found unchanged, whatever day the original names.
 */
export function isPossiblyOutdated(
  kind: Kind,
  { date, readAt }: Dated,
  now: Date,
  months = KNOWLEDGE_OUTDATED_MONTHS,
): boolean {
  return now >= outdatedFrom(new Date(kind === "files" && date !== null ? date : readAt), months);
}

/** `months` after `day`; on the last day of a month that is too short. */
export function outdatedFrom(day: Date, months: number): Date {
  const end = new Date(day);
  end.setUTCMonth(end.getUTCMonth() + months);
  if (end.getUTCDate() !== day.getUTCDate()) end.setUTCDate(0);
  return end;
}
