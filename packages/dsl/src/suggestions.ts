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
 *
 * Every distance is a bounded one (`distance`, by default {@link boundedEditDistance}): the
 * case-insensitive one by the limit and the best so far, and the tie-breaks only on a tie, each
 * by the best value so far. A candidate that wins on the case-insensitive distance alone, a single
 * one included, costs no further comparison.
 */
export function closestCandidate(
  written: string,
  candidates: Iterable<string>,
  distance: BoundedDistance = boundedEditDistance,
): string | undefined {
  const limit = Math.max(1, Math.floor(written.length * 0.4));
  const lower = written.toLowerCase();
  /** The exact distance of `a` and `b`, or `cap + 1` when it is more than `cap`. */
  const capped = (a: string, b: string, cap: number) =>
    distance(a, b, Math.min(cap, Math.max(a.length, b.length)));
  /** The smallest case-sensitive distance of `written` to one of `tails`, capped. */
  const exactOf = (tails: readonly string[], cap: number) =>
    Math.min(...tails.map((tail) => capped(written, tail, cap)));
  let best: Closest | undefined;
  for (const candidate of new Set(candidates)) {
    if (candidate === written) continue;
    // A candidate farther than the best so far cannot win; one as far can, on the tie-breaks.
    const bound = Math.min(limit, best?.distance ?? limit);
    let nearest = Number.POSITIVE_INFINITY;
    let tails: string[] = [];
    for (const tail of trailingPaths(candidate)) {
      const d = distance(lower, tail.toLowerCase(), Math.min(bound, nearest));
      if (d > bound || d > nearest) continue;
      if (d < nearest) tails = [];
      nearest = d;
      tails.push(tail);
    }
    if (nearest > bound) continue;
    if (best === undefined || nearest < best.distance) {
      best = { candidate, distance: nearest, tails };
      continue;
    }
    // The same case-insensitive distance: the exact case decides, then the whole path, then
    // the code-unit order. Each is computed once for the best and bounded by it for the other.
    best.exact ??= exactOf(best.tails, Number.POSITIVE_INFINITY);
    const exact = exactOf(tails, best.exact);
    if (exact > best.exact) continue;
    if (exact < best.exact) {
      best = { candidate, distance: nearest, tails, exact };
      continue;
    }
    best.whole ??= capped(written, best.candidate, Number.POSITIVE_INFINITY);
    const whole = capped(written, candidate, best.whole);
    if (
      whole < best.whole ||
      (whole === best.whole && compareStrings(candidate, best.candidate) < 0)
    ) {
      best = { candidate, distance: nearest, tails, exact, whole };
    }
  }
  return best?.candidate;
}

/** A distance of `a` and `b` that is exact up to `max` and `max + 1` beyond it. */
export type BoundedDistance = (a: string, b: string, max: number) => number;

/**
 * The closest candidate so far: its case-insensitive distance and the tails that reach it; the
 * tie-breaks `exact` (case-sensitive, over those tails) and `whole` (the whole path) once a tie
 * needs them.
 */
interface Closest {
  readonly candidate: string;
  readonly distance: number;
  readonly tails: readonly string[];
  exact?: number;
  whole?: number;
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

/**
 * The edit distance of `a` and `b` if it is at most `max`, else `max + 1`: only the cells within
 * `max` of the diagonal are computed, and it stops at the first row above `max`, so the cost is
 * `a.length × (2 max + 1)`, never `a.length × b.length`. The length difference alone can exceed it.
 */
export function boundedEditDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  const over = max + 1;
  if (Math.abs(a.length - b.length) > max) return over;
  let previous: number[] = Array.from({ length: b.length + 1 }, (_, j) => (j <= max ? j : over));
  let current: number[] = new Array<number>(b.length + 1).fill(over);
  for (let i = 1; i <= a.length; i++) {
    const from = Math.max(1, i - max);
    const to = Math.min(b.length, i + max);
    current[from - 1] = from === 1 ? Math.min(i, over) : over;
    let rowMin = current[from - 1] as number;
    for (let j = from; j <= to; j++) {
      const substitution = (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      const cell = Math.min(
        over,
        (previous[j] as number) + 1,
        (current[j - 1] as number) + 1,
        substitution,
      );
      current[j] = cell;
      if (cell < rowMin) rowMin = cell;
    }
    if (to < b.length) current[to + 1] = over;
    if (rowMin > max) return over;
    [previous, current] = [current, previous];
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
    // Before the last capital of a run that a lowercase letter follows (`ERPSystem` → `ERP_System`);
    // a lookahead, so a long run of capitals is read once.
    .replace(/([A-Z])(?=[A-Z][a-z])/g, "$1_")
    .toLowerCase()
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return isLowerSnakeCase(snake) ? snake : undefined;
}
