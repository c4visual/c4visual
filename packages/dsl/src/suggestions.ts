// "Did you mean …?" for unknown references (C4V-REF-001) and the lower_snake_case form of an
// identifier (C4V-ID-002).

import { compareStrings } from "./names.js";

/**
 * The candidate closest to `written`, or `undefined` if none is close enough. A candidate matches
 * by its whole path or by a trailing part of it, so `versand` suggests `logistik.versand` and
 * `pps` suggests `erp.pps`. Distances are edit distances, case-insensitive (case differences break
 * ties); at most 40 % of the written text may differ (at least one character), and never more than
 * {@link MAX_SUGGESTION_DISTANCE} characters. Ties go to the shorter distance on the whole path,
 * then to the code-unit order of the candidates, so the result is deterministic. A text or a
 * candidate longer than {@link MAX_SUGGESTION_LENGTH} has no part in it: nobody mistypes such a
 * name by hand, and comparing it costs its length.
 *
 * Every distance is a bounded one (`distance`, by default {@link boundedEditDistance}): the
 * case-insensitive one by the limit and the best so far, and the tie-breaks only on a tie, each
 * by the best value so far. A candidate that wins on the case-insensitive distance alone, a single
 * one included, costs no further comparison. One that is too far by its length or by its letters
 * alone costs none at all.
 *
 * `known` keeps what is derived from a candidate for the next call; it never changes the result.
 */
export function closestCandidate(
  written: string,
  candidates: Iterable<string>,
  distance: BoundedDistance = boundedEditDistance,
  known: Map<string, readonly Tail[]> = new Map(),
): string | undefined {
  if (written.length > MAX_SUGGESTION_LENGTH) return undefined;
  const limit = Math.min(MAX_SUGGESTION_DISTANCE, Math.max(1, Math.floor(written.length * 0.4)));
  const lower = written.toLowerCase();
  const letters = lettersOf(lower);
  /** The exact distance of `a` and `b`, or `cap + 1` when it is more than `cap`. */
  const capped = (a: string, b: string, cap: number) =>
    distance(a, b, Math.min(cap, Math.max(a.length, b.length)));
  /** The smallest case-sensitive distance of `written` to one of `tails`, capped. */
  const exactOf = (tails: readonly string[], cap: number) =>
    Math.min(...tails.map((tail) => capped(written, tail, cap)));
  let best: Closest | undefined;
  for (const candidate of new Set(candidates)) {
    if (candidate === written || candidate.length > MAX_SUGGESTION_LENGTH) continue;
    let paths = known.get(candidate);
    if (paths === undefined) {
      paths = trailingPaths(candidate).map((text) => {
        const lower = text.toLowerCase();
        return { text, lower, letters: lettersOf(lower) };
      });
      known.set(candidate, paths);
    }
    // A candidate farther than the best so far cannot win; one as far can, on the tie-breaks.
    const bound = Math.min(limit, best?.distance ?? limit);
    let nearest = Number.POSITIVE_INFINITY;
    let tails: string[] = [];
    for (const tail of paths) {
      const max = Math.min(bound, nearest);
      if (Math.abs(lower.length - tail.lower.length) > max) continue;
      if (lettersApart(letters, tail.letters) > max) continue;
      const d = distance(lower, tail.lower, max);
      if (d > max) continue;
      if (d < nearest) tails = [];
      nearest = d;
      tails.push(tail.text);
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

/** The longest name that gets a suggestion or is one. */
export const MAX_SUGGESTION_LENGTH = 100;
/** The most characters a suggestion may differ in, whatever the name's length. */
export const MAX_SUGGESTION_DISTANCE = 8;

/**
 * The suggestions of one file: `closestCandidate`, with the last result per written name kept while
 * its candidates stay the same (a name that is gone is often referenced many times) and the
 * candidates' parts kept over all names.
 */
export class Suggestions {
  private readonly known = new Map<string, readonly Tail[]>();
  private readonly results = new Map<
    string,
    { readonly candidates: readonly string[]; readonly suggestion: string | undefined }
  >();

  closest(written: string, candidates: readonly string[]): string | undefined {
    const kept = this.results.get(written);
    if (
      kept !== undefined &&
      kept.candidates.length === candidates.length &&
      kept.candidates.every((candidate, index) => candidate === candidates[index])
    ) {
      return kept.suggestion;
    }
    const suggestion = closestCandidate(written, candidates, boundedEditDistance, this.known);
    this.results.set(written, { candidates, suggestion });
    return suggestion;
  }
}

/** A trailing part of a candidate's path as it is compared. */
interface Tail {
  readonly text: string;
  readonly lower: string;
  readonly letters: Letters;
}

/** The characters a text holds, 32 classes each below and from `@` on: two sets of bits. */
type Letters = readonly [number, number];

function lettersOf(text: string): Letters {
  let low = 0;
  let high = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 64) low |= 1 << (code & 31);
    else high |= 1 << (code & 31);
  }
  return [low, high];
}

/**
 * At most the edit distance of two texts: every class of characters that only one of them holds
 * takes an edit of its own.
 */
function lettersApart(a: Letters, b: Letters): number {
  return Math.max(bits(a[0] & ~b[0]) + bits(a[1] & ~b[1]), bits(b[0] & ~a[0]) + bits(b[1] & ~a[1]));
}

/** The bits set in a 32-bit number. */
function bits(value: number): number {
  let count = value - ((value >>> 1) & 0x55555555);
  count = (count & 0x33333333) + ((count >>> 2) & 0x33333333);
  return Math.imul((count + (count >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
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
  // What both start and end with costs no edit: only the part between is compared.
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) start++;
  let end = 0;
  while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return bandedDistance(a.slice(start, a.length - end), b.slice(start, b.length - end), max);
}

/** {@link boundedEditDistance} of two texts whose lengths differ by at most `max`. */
function bandedDistance(a: string, b: string, max: number): number {
  const over = max + 1;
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
