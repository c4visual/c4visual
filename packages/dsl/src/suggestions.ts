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
  let best: Closest | undefined;
  for (const candidate of new Set(candidates)) {
    if (candidate === written) continue;
    // A candidate farther than the best so far cannot win; one as far can, on the tie-breaks.
    const bound = Math.min(limit, best?.distance ?? limit);
    let distance = Number.POSITIVE_INFINITY;
    let exact = Number.POSITIVE_INFINITY;
    for (const tail of trailingPaths(candidate)) {
      const d = boundedEditDistance(lower, tail.toLowerCase(), bound);
      if (d > bound || d > distance) continue;
      const e = editDistance(written, tail);
      if (d < distance || e < exact) {
        distance = d;
        exact = e;
      }
    }
    if (distance > bound) continue;
    if (best === undefined || distance < best.distance || exact < best.exact) {
      best = { candidate, distance, exact };
      continue;
    }
    if (exact > best.exact) continue;
    // The same distance both ways: the whole path decides, then the code-unit order.
    best.whole ??= editDistance(written, best.candidate);
    const whole = editDistance(written, candidate);
    if (
      whole < best.whole ||
      (whole === best.whole && compareStrings(candidate, best.candidate) < 0)
    ) {
      best = { candidate, distance, exact, whole };
    }
  }
  return best?.candidate;
}

/** The closest candidate so far; `whole` (its distance on the whole path) once a tie needs it. */
interface Closest {
  readonly candidate: string;
  readonly distance: number;
  readonly exact: number;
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
