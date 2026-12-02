/**
 * Presentation rules of "API-Tokens (alle)" (docs/design/README.md, "Administration · API-Tokens
 * (alle)"): who owns a token, the order, the search and the counts. Pure functions; no React.
 */
import type { AdminApiToken, ApiTokenOwner } from "@c4visual/api-contract";
import { z } from "zod";

/** Search params of `/admin/api-tokens`: the text of "Nach Person oder Name filtern". */
export const AllTokensSearch = z.object({
  q: z.string().max(200).optional().catch(undefined),
});

export type AllTokensSearch = z.infer<typeof AllTokensSearch>;

export function parseAllTokensSearch(search: Record<string, unknown>): AllTokensSearch {
  return AllTokensSearch.parse(search);
}

/** An owner as the page names them: the display name of their last sign-in, else email, else id. */
export function ownerName(owner: ApiTokenOwner): string {
  return owner.displayName ?? owner.email ?? owner.id;
}

/**
 * Sorted by person, then name, in the locale's order (the server sends them oldest first). Ties
 * keep a stable order by owner id and token id.
 */
export function sortAllTokens(
  tokens: readonly AdminApiToken[],
  locale: string,
): readonly AdminApiToken[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...tokens].sort(
    (a, b) =>
      collator.compare(ownerName(a.owner), ownerName(b.owner)) ||
      byId(a.owner.id, b.owner.id) ||
      collator.compare(a.name, b.name) ||
      byId(a.id, b.id),
  );
}

/**
 * The tokens whose owner (name or email) or token name contains the search text, ignoring case
 * and surrounding spaces; all of them for an empty search.
 */
export function filterAllTokens(
  tokens: readonly AdminApiToken[],
  search: string | undefined,
  locale: string,
): readonly AdminApiToken[] {
  const needle = (search ?? "").trim().toLocaleLowerCase(locale);
  if (needle === "") return tokens;
  return tokens.filter((token) =>
    [ownerName(token.owner), token.owner.email ?? "", token.name].some((text) =>
      text.toLocaleLowerCase(locale).includes(needle),
    ),
  );
}

/** "12 Tokens · 4 Personen": the tokens and their distinct owners. */
export function tokenCounts(tokens: readonly AdminApiToken[]): {
  readonly tokens: number;
  readonly people: number;
} {
  return { tokens: tokens.length, people: new Set(tokens.map((token) => token.owner.id)).size };
}

/**
 * Where "Alle Tokens widerrufen" shows: on the first shown row of each person with
 * two or more tokens (counted over all of them, not only the shown ones; one token has its own
 * "Widerrufen"). Maps that row's token id to the person's token count.
 */
export function revokeAllOffers(
  shown: readonly AdminApiToken[],
  all: readonly AdminApiToken[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const token of all) counts.set(token.owner.id, (counts.get(token.owner.id) ?? 0) + 1);
  const offers = new Map<string, number>();
  const seen = new Set<string>();
  for (const token of shown) {
    if (seen.has(token.owner.id)) continue;
    seen.add(token.owner.id);
    const count = counts.get(token.owner.id) ?? 0;
    if (count >= 2) offers.set(token.id, count);
  }
  return offers;
}
