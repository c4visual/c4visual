// "Did you mean …?" for unknown references (C4V-REF-001) and the lower_snake_case form of an
// identifier (C4V-ID-002).

import { compareStrings } from "./names.js";

/**
 * The candidate closest to `written`, or `undefined` if none is close enough. A candidate matches
 * by its whole path or by a trailing part of it, so `versand` suggests `logistik.versand` and
 * `pps` suggests `erp.pps`. Distances are edit distances, case-insensitive (case differences break
 * ties); at most 40 % of the written text may differ (at least one character). Ties go to the
 * shorter distance on the whole path, then to the code-unit order of the candidates, so the
 * result is deterministic.
 */
export function closestCandidate(
  written: string,
  candidates: Iterable<string>,
): string | undefined {
  const limit = Math.max(1, Math.floor(written.length * 0.4));
  const lower = written.toLowerCase();
  let best: { candidate: string; distance: number; exact: number; whole: number } | undefined;
  for (const candidate of new Set(candidates)) {
    if (candidate === written) continue;
    let distance = Number.POSITIVE_INFINITY;
    let exact = Number.POSITIVE_INFINITY;
    for (const tail of trailingPaths(candidate)) {
      const d = editDistance(lower, tail.toLowerCase());
      const e = editDistance(written, tail);
      if (d < distance || (d === distance && e < exact)) {
        distance = d;
        exact = e;
      }
    }
    if (distance > limit) continue;
    const whole = editDistance(written, candidate);
    if (
      best === undefined ||
      distance < best.distance ||
      (distance === best.distance &&
        (exact < best.exact ||
          (exact === best.exact &&
            (whole < best.whole ||
              (whole === best.whole && compareStrings(candidate, best.candidate) < 0)))))
    ) {
      best = { candidate, distance, exact, whole };
    }
  }
  return best?.candidate;
}

/** `a.b.c` → `a.b.c`, `b.c`, `c`. */
function trailingPaths(path: string): string[] {
  const segments = path.split(".");
  return segments.map((_, index) => segments.slice(index).join("."));
}

/** Levenshtein distance (insertions, deletions, substitutions), by UTF-16 code unit. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min(
        (previous[j] as number) + 1,
        (current[j - 1] as number) + 1,
        substitution,
      );
    }
    previous = current;
  }
  return previous[b.length] as number;
}

/** `lower_snake_case`: lowercase letters and digits in `_`-separated words (spec §2). */
const LOWER_SNAKE_CASE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export function isLowerSnakeCase(id: string): boolean {
  return LOWER_SNAKE_CASE.test(id);
}

/**
 * The `lower_snake_case` form of an identifier (`OrderToCash` → `order_to_cash`,
 * `ERPSystem` → `erp_system`, `O2C` → `o2c`, `cnc__01_` → `cnc_01`), or `undefined` if there is
 * none (an id of underscores and digits only).
 */
export function toLowerSnakeCase(id: string): string | undefined {
  const snake = id
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return isLowerSnakeCase(snake) ? snake : undefined;
}
