import type { KnowledgeOriginal } from "@c4visual/api-contract";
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
