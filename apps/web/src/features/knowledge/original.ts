import type { KnowledgeOriginal, KnowledgePageHit } from "@c4visual/api-contract";
import type { TFunction } from "i18next";

/** The place of an original in words: its address, or the file with its page or slide. */
export function originalText(t: TFunction, original: KnowledgeOriginal): string {
  if (original.kind === "web") return original.url;
  const { file, page, slide, path } = original;
  if (page !== undefined) return t("knowledge.place.page", { file, page });
  if (slide !== undefined) return t("knowledge.place.slide", { file, slide });
  if (path !== undefined) return t("knowledge.place.path", { file, path });
  return file;
}

/** The headings above the passage, without the title: „Kapitel: Bestellung › Freigabe“. */
export function chapterText(t: TFunction, [, ...headings]: readonly string[]): string | undefined {
  return headings.length === 0
    ? undefined
    : t("knowledge.search.chapter", { chapter: headings.join(" › ") });
}

/** Source, chapter and page: „Handbuch Einkauf · Kapitel: Freigabe · einkauf.pdf, Seite 12“. The address of a web page says nothing to a person. */
export function placeText(t: TFunction, hit: KnowledgePageHit): string {
  return [
    hit.sourceName,
    chapterText(t, hit.path),
    hit.original.kind === "file" ? originalText(t, hit.original) : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
}
