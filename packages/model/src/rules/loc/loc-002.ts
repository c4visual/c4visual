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
 * element (ties: the smallest key).
 */
export const loc002: Rule = {
  code: "C4V-LOC-002",
  severity: "warning",
  check(model) {
    const elements = elementsOfKind(model, ...LOCAL_KINDS);
    const catalog = elements.filter((element) => element.provenance.department === undefined);
    return elements
      .filter((element) => element.provenance.local)
      .flatMap((local) => {
        const match = mostSimilar(local, catalog);
        return match === undefined
          ? []
          : [finding(loc002, local, { element: local.key, catalogElement: match.key })];
      })
      .sort(compareDiagnostics);
  },
};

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
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (x === "" || y === "") return 0;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  const similarity = 1 - levenshtein(shorter, longer) / longer.length;
  if (similarity >= SIMILARITY_THRESHOLD) return similarity;
  const contained = shorter.length >= MIN_CONTAINED_LENGTH && longer.includes(shorter);
  return contained && similarity >= MIN_CONTAINED_SIMILARITY ? similarity : 0;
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

function mostSimilar(
  local: LocalCapableElement,
  catalog: readonly LocalCapableElement[],
): LocalCapableElement | undefined {
  let best: LocalCapableElement | undefined;
  let bestSimilarity = 0;
  // `catalog` is sorted by key, so on equal similarity the smallest key wins.
  for (const candidate of catalog) {
    if (!comparable(local, candidate)) continue;
    const similarity = Math.max(
      ...[local.id, local.name].flatMap((x) =>
        [candidate.id, candidate.name].map((y) => nameSimilarity(x, y)),
      ),
    );
    if (similarity > bestSimilarity) {
      best = candidate;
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

/** Edit distance (insert, delete, substitute) over UTF-16 code units. */
function levenshtein(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitute = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, substitute);
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
