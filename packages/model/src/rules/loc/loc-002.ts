import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import type { Interface } from "../../types/interface";
import { finding, type Rule } from "../rule";
import { LOCAL_KINDS, type LocalCapableElement } from "./local";

/** Name similarity at or above this counts as similar. */
export const SIMILARITY_THRESHOLD = 0.8;
/** Below the threshold, a name contained in the other still counts if it is at least this long… */
export const MIN_CONTAINED_LENGTH = 4;
/** …and its similarity (= its share of the longer name) is at least this. */
export const MIN_CONTAINED_SIMILARITY = 0.5;

/**
 * C4V-LOC-002 (warning): local element looks like an existing catalog element (spec §12), so it
 * should probably be mapped to it.
 *
 * A local element is compared with the catalog elements of the same kind (system with system,
 * …); local interfaces only with catalog interfaces between the same endpoints. Ids and display
 * names are compared crosswise with `nameSimilarity`; the finding names the most similar catalog
 * element (ties: the smallest key). Each element's id and name are normalized once, and a pair is
 * measured only as far as it can still be similar (`normalizedSimilarity`), so many local and
 * catalog elements cost little more than their names' length per pair.
 */
export const loc002: Rule = {
  code: "C4V-LOC-002",
  severity: "warning",
  check(model) {
    const elements = elementsOfKind(model, ...LOCAL_KINDS).map(
      (element): Named => ({
        element,
        names: [normalizeName(element.id), normalizeName(element.name)],
      }),
    );
    const catalog = elements.filter(({ element }) => element.provenance.department === undefined);
    return elements
      .filter(({ element }) => element.provenance.local)
      .flatMap((local) => {
        const match = mostSimilar(local, catalog);
        return match === undefined
          ? []
          : [
              finding(loc002, local.element, {
                element: local.element.key,
                catalogElement: match.key,
              }),
            ];
      })
      .sort(compareDiagnostics);
  },
};

/** An element with its id and display name normalized (`normalizeName`). */
interface Named {
  readonly element: LocalCapableElement;
  readonly names: readonly [string, string];
}

/**
 * Similarity of two names in [0, 1], or 0 when they are not similar. Both are normalized first:
 * lowercase, umlauts transliterated (`ä` → `ae`, `ß` → `ss`), other diacritics dropped, then only
 * `a–z` and `0–9` kept (`Lagerverwaltung (LVS)` → `lagerverwaltunglvs`). Similarity is
 * 1 − Levenshtein distance / length of the longer name. Similar means at least
 * `SIMILARITY_THRESHOLD` (0.8), or at least `MIN_CONTAINED_SIMILARITY` (0.5) when one name
 * contains the other and the shorter one has `MIN_CONTAINED_LENGTH` (4) or more characters
 * (`Lagerverwaltung` vs `Lagerverwaltung (LVS)`). Names of up to four characters (`ERP`, `MES`)
 * only match themselves: one edit already drops them below the threshold.
 */
export function nameSimilarity(a: string, b: string): number {
  return normalizedSimilarity(normalizeName(a), normalizeName(b));
}

export function normalizeName(name: string): string {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * `nameSimilarity` of two normalized names, measured only as far as needed. The distance is at
 * least the difference of the lengths, so a name more than twice as long as the other reaches
 * neither threshold. A contained name is exactly that difference away, so containment decides
 * without a distance. Otherwise only a distance that reaches `SIMILARITY_THRESHOLD` matters, so
 * the distance is computed without the common start and end, in a band of that width, and stops as
 * soon as it is exceeded.
 */
function normalizedSimilarity(x: string, y: string): number {
  if (x === "" || y === "") return 0;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  if (2 * shorter.length < longer.length) return 0;
  if (longer.includes(shorter)) {
    const similarity = 1 - (longer.length - shorter.length) / longer.length;
    if (similarity >= SIMILARITY_THRESHOLD) return similarity;
    return shorter.length >= MIN_CONTAINED_LENGTH && similarity >= MIN_CONTAINED_SIMILARITY
      ? similarity
      : 0;
  }
  // The largest distance that still reaches the threshold, in the same arithmetic as below.
  let limit = Math.floor(longer.length * (1 - SIMILARITY_THRESHOLD));
  while (1 - (limit + 1) / longer.length >= SIMILARITY_THRESHOLD) limit++;
  while (limit >= 0 && 1 - limit / longer.length < SIMILARITY_THRESHOLD) limit--;
  if (limit < longer.length - shorter.length) return 0;
  // A common start and end cost no edit: the distance is that of what lies between.
  let start = 0;
  while (start < shorter.length && shorter[start] === longer[start]) start++;
  let end = 0;
  while (
    end < shorter.length - start &&
    shorter[shorter.length - 1 - end] === longer[longer.length - 1 - end]
  ) {
    end++;
  }
  const distance = boundedLevenshtein(
    shorter.slice(start, shorter.length - end),
    longer.slice(start, longer.length - end),
    limit,
  );
  if (distance > limit) return 0;
  return 1 - distance / longer.length;
}

function mostSimilar(local: Named, catalog: readonly Named[]): LocalCapableElement | undefined {
  let best: LocalCapableElement | undefined;
  let bestSimilarity = 0;
  // `catalog` is sorted by key, so on equal similarity the smallest key wins.
  for (const candidate of catalog) {
    if (!comparable(local.element, candidate.element)) continue;
    let similarity = 0;
    for (const x of local.names) {
      for (const y of candidate.names)
        similarity = Math.max(similarity, normalizedSimilarity(x, y));
    }
    if (similarity > bestSimilarity) {
      best = candidate.element;
      bestSimilarity = similarity;
    }
  }
  return best;
}

function comparable(local: LocalCapableElement, candidate: LocalCapableElement): boolean {
  if (local.kind === "interface") {
    return candidate.kind === "interface" && sameEndpoints(local, candidate);
  }
  return local.kind === candidate.kind;
}

function sameEndpoints(a: Interface, b: Interface): boolean {
  if (a.source === b.source && a.target === b.target) return true;
  return (a.bidirectional || b.bidirectional) && a.source === b.target && a.target === b.source;
}

/**
 * Edit distance (insert, delete, substitute) over UTF-16 code units of `a` (the shorter) and `b`,
 * when it is at most `limit`; otherwise some number above `limit`. Only the cells within `limit`
 * of the diagonal are computed (any other is above it), and the walk stops when a whole row is.
 */
function boundedLevenshtein(a: string, b: string, limit: number): number {
  const over = limit + 1;
  let previous = new Int32Array(b.length + 1).fill(over);
  let current = new Int32Array(b.length + 1).fill(over);
  for (let j = 0; j <= Math.min(b.length, limit); j++) previous[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const from = Math.max(1, i - limit);
    const to = Math.min(b.length, i + limit);
    // The cells beside the band keep `over`: the band moves one cell per row.
    current[from - 1] = from === 1 && i <= limit ? i : over;
    if (to < b.length) current[to + 1] = over;
    let rowMin = current[from - 1] as number;
    const char = a.charCodeAt(i - 1);
    for (let j = from; j <= to; j++) {
      const substitute = (previous[j - 1] as number) + (char === b.charCodeAt(j - 1) ? 0 : 1);
      const cell = Math.min(
        (previous[j] as number) + 1,
        (current[j - 1] as number) + 1,
        substitute,
        over,
      );
      current[j] = cell;
      if (cell < rowMin) rowMin = cell;
    }
    if (rowMin > limit) return over;
    [previous, current] = [current, previous];
  }
  return previous[b.length] as number;
}
