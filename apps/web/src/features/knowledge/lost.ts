import type { KnowledgeLost } from "@c4visual/api-contract";
import type { TFunction } from "i18next";

/** What the original has and a page does not: „2 Tabellen vereinfacht, 1 Diagramm fehlt“; empty when nothing is missing. An uncertain order has a sentence of its own. */
export function lostText(t: TFunction, locale: string, lost: readonly KnowledgeLost[]): string {
  const number = new Intl.NumberFormat(locale);
  return lost
    .filter(({ code }) => code !== "layout-doubtful")
    .map(({ code, count }) =>
      t(`knowledge.page.lost.${code}`, { count, number: number.format(count) }),
    )
    .join(", ");
}
