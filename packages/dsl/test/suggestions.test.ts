import { describe, expect, test } from "vitest";
import { compareStrings } from "../src/names.js";
import {
  type BoundedDistance,
  boundedEditDistance,
  closestCandidate,
  editDistance,
  isLowerSnakeCase,
  MAX_SUGGESTION_DISTANCE,
  MAX_SUGGESTION_LENGTH,
  Suggestions,
  toLowerSnakeCase,
} from "../src/suggestions.js";

describe("the work of a suggestion", () => {
  /**
   * The bounded distance, counting its work: each call costs at most `a.length × (2 max + 1)`
   * cells (the band), never more than `a.length × b.length`.
   */
  function counting(): { distance: BoundedDistance; calls: number; cells: () => number } {
    const sizes: number[] = [];
    const counter = {
      calls: 0,
      distance: (a: string, b: string, max: number) => {
        counter.calls++;
        sizes.push(Math.min(a.length * (2 * max + 1), a.length * b.length));
        return boundedEditDistance(a, b, max);
      },
      cells: () => sizes.reduce((sum, size) => sum + size, 0),
    };
    return counter;
  }

  // The longest names that are compared, with a character left to differ in.
  const long = "a".repeat(MAX_SUGGESTION_LENGTH - 2);
  const length = MAX_SUGGESTION_LENGTH - 1;

  test("a single candidate: one bounded comparison, no tie-break", () => {
    const work = counting();
    expect(closestCandidate(`${long}x`, [`${long}y`], work.distance)).toBe(`${long}y`);
    expect(work.calls).toBe(1);
    // The band of the most characters that may differ, not of 40 % of the name.
    expect(work.cells()).toBeLessThanOrEqual(length * (2 * MAX_SUGGESTION_DISTANCE + 1));
  });

  test("a candidate decided by the case-insensitive distance costs no tie-break", () => {
    const work = counting();
    const near = `${long}y`;
    const far = `${long}yy`;
    expect(closestCandidate(`${long}x`, [near, far], work.distance)).toBe(near);
    // One comparison each; the second is bounded by the first's distance (1): a band of 3.
    expect(work.calls).toBe(2);
    expect(work.cells()).toBeLessThanOrEqual(
      length * (2 * MAX_SUGGESTION_DISTANCE + 1) + length * 3,
    );
  });

  test("a candidate too far by its length or its letters is not compared at all", () => {
    const work = counting();
    expect(closestCandidate(long, ["a", "b".repeat(5_000)], work.distance)).toBeUndefined();
    expect(closestCandidate("lager", ["pumpe", "1234"], work.distance)).toBeUndefined();
    expect(work.calls).toBe(0);
    expect([boundedEditDistance("a", long, 1), boundedEditDistance(long, "a", 1)]).toEqual([2, 2]);
  });

  test("a name over the length limit gets no suggestion and is none, at no cost", () => {
    const work = counting();
    const over = "a".repeat(MAX_SUGGESTION_LENGTH);
    expect(closestCandidate(`${over}x`, [over], work.distance)).toBeUndefined();
    expect(closestCandidate(over, [`${over}x`], work.distance)).toBeUndefined();
    expect(work.calls).toBe(0);
    expect(closestCandidate(`${over.slice(1)}x`, [over])).toBe(over);
  });

  test("a file's repeated name is searched once per list of candidates", () => {
    const suggestions = new Suggestions();
    /** A list that counts the passes over it. */
    let passes = 0;
    const listOf = (names: readonly string[]) =>
      new Proxy(names, {
        get(target, property, receiver) {
          if (property === Symbol.iterator) passes++;
          return Reflect.get(target, property, receiver);
        },
      });
    expect(suggestions.closest("crn", listOf(["crm", "erp"]))).toBe("crm");
    expect(passes).toBe(1);
    expect(suggestions.closest("crn", listOf(["crm", "erp"]))).toBe("crm");
    expect(passes).toBe(1);
    // Another scope sees other names: never the kept answer.
    expect(suggestions.closest("crn", listOf(["cra", "erp"]))).toBe("cra");
    expect(suggestions.closest("crn", listOf(["erp"]))).toBeUndefined();
    expect(suggestions.closest("crn", listOf(["crm", "erp"]))).toBe("crm");
    expect(passes).toBe(4);
  });

  test("a tie: the tie-breaks are bounded by the best candidate's values", () => {
    const work = counting();
    // Both differ in one letter ignoring case; the exact case decides for `Erp`.
    expect(closestCandidate("Erx", ["ERP", "Erp"], work.distance)).toBe("Erp");
    expect(work.calls).toBeLessThanOrEqual(4);
  });
});

describe("closestCandidate (did you mean …?)", () => {
  test.each([
    ["typo", "crn", ["crm", "erp", "mes"], "crm"],
    ["case", "ERP", ["erp", "crm"], "erp"],
    ["missing department path", "versand", ["logistik.versand", "vertrieb"], "logistik.versand"],
    ["missing system path", "pps", ["erp", "erp.pps", "mes"], "erp.pps"],
    ["typo in a trailing part", "versnad", ["logistik.versand"], "logistik.versand"],
    ["closest wins", "erp.ppss", ["erp.pps", "erp.ps"], "erp.pps"],
    ["exact case breaks ties", "Erp", ["ERP", "erp", "Erp_x"], "erp"],
    ["code-unit order breaks ties", "ab", ["ax", "ay", "xb"], "ax"],
    ["nothing close", "buchhaltung", ["erp", "crm"], undefined],
    ["the written text itself is no suggestion", "erp", ["erp"], undefined],
    ["no candidates", "erp", [], undefined],
  ])("%s", (_, written, candidates, expected) => {
    expect(closestCandidate(written, candidates)).toBe(expected);
  });

  test("at most 40 % of the text may differ", () => {
    expect(closestCandidate("abcde", ["abcxy"])).toBe("abcxy");
    expect(closestCandidate("abcde", ["abxyz"])).toBeUndefined();
    expect(closestCandidate("ab", ["xy"])).toBeUndefined();
  });

  test("in a long name at most eight characters may differ", () => {
    const name = "auftragsabwicklungsleitstand_nord";
    expect(closestCandidate(`${name}_1234567`, [name])).toBe(name);
    expect(closestCandidate(`${name}_12345678`, [name])).toBeUndefined();
  });

  test("does not depend on the order of the candidates", () => {
    const candidates = ["erp.pps", "mes.pps", "pms", "erp"];
    expect(closestCandidate("pps", candidates)).toBe("erp.pps");
    expect(closestCandidate("pps", [...candidates].reverse())).toBe("erp.pps");
  });
});

test("editDistance", () => {
  expect(editDistance("", "")).toBe(0);
  expect(editDistance("abc", "")).toBe(3);
  expect(editDistance("kitten", "sitting")).toBe(3);
  expect(editDistance("erp", "erp")).toBe(0);
});

describe("lower_snake_case", () => {
  test.each(["erp", "cnc_01", "bde_mde", "p2p", "a1_b2"])("%s conforms", (id) => {
    expect(isLowerSnakeCase(id)).toBe(true);
  });

  test.each([
    ["OrderToCash", "order_to_cash"],
    ["ERPSystem", "erp_system"],
    ["O2C", "o2c"],
    ["Lane_Innendienst", "lane_innendienst"],
    ["cnc__01_", "cnc_01"],
    ["XMLHttpRequest", "xml_http_request"],
    ["ABCDef", "abc_def"],
    ["ABCDefGHIjk", "abc_def_gh_ijk"],
    ["ABcDEf", "a_bc_d_ef"],
    ["_x", "x"],
    ["_1", undefined],
  ])("%s → %s", (id, expected) => {
    expect(isLowerSnakeCase(id)).toBe(false);
    expect(toLowerSnakeCase(id)).toBe(expected);
  });
});

test("a long run of capitals is read once (no backtracking over the run)", () => {
  const run = "A".repeat(200_000);
  expect(toLowerSnakeCase(`${run}Bc`)).toBe(`${"a".repeat(200_000)}_bc`);
  expect(toLowerSnakeCase(run)).toBe("a".repeat(200_000));
});

describe("the bounded search gives the same suggestion as comparing every candidate fully", () => {
  /** The full comparison: every distance of every candidate and tail, as before the bounds. */
  function reference(written: string, candidates: Iterable<string>): string | undefined {
    const limit = Math.min(MAX_SUGGESTION_DISTANCE, Math.max(1, Math.floor(written.length * 0.4)));
    const lower = written.toLowerCase();
    let best: { candidate: string; distance: number; exact: number; whole: number } | undefined;
    for (const candidate of new Set(candidates)) {
      if (candidate === written) continue;
      let distance = Number.POSITIVE_INFINITY;
      let exact = Number.POSITIVE_INFINITY;
      const segments = candidate.split(".");
      for (const tail of segments.map((_, index) => segments.slice(index).join("."))) {
        const d = editDistance(lower, tail.toLowerCase());
        const e = editDistance(written, tail);
        if (d < distance || (d === distance && e < exact)) {
          distance = d;
          exact = e;
        }
      }
      if (distance > limit) continue;
      const whole = editDistance(written, candidate);
      const better =
        best === undefined ||
        distance < best.distance ||
        (distance === best.distance &&
          (exact < best.exact ||
            (exact === best.exact &&
              (whole < best.whole ||
                (whole === best.whole && compareStrings(candidate, best.candidate) < 0)))));
      if (better) best = { candidate, distance, exact, whole };
    }
    return best?.candidate;
  }

  /** A fixed pseudo-random sequence (no fuzzing: the same words every run). */
  function words(count: number, seed: number, letters = "abAB.", longest = 7): string[] {
    let state = seed;
    const next = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state;
    };
    return Array.from({ length: count }, () => {
      const length = 1 + (next() % longest);
      return Array.from({ length }, () => letters[next() % letters.length]).join("");
    });
  }

  test("on 300 written texts against 40 candidates each", () => {
    const written = words(300, 1);
    for (const [index, text] of written.entries()) {
      const candidates = words(40, index + 2);
      expect(closestCandidate(text, candidates), text).toBe(reference(text, candidates));
    }
  });

  test("on longer names over letters, digits and `_`, one after the other in one file", () => {
    const candidates = words(60, 3, "aeRt_19.", 30);
    const suggestions = new Suggestions();
    for (const text of words(200, 4, "aeRt_19.", 30)) {
      const expected = reference(text, candidates);
      expect(closestCandidate(text, candidates), text).toBe(expected);
      expect(suggestions.closest(text, candidates), text).toBe(expected);
    }
  });

  test("boundedEditDistance is the edit distance up to the bound, else bound + 1", () => {
    const all = words(60, 7);
    for (const a of all) {
      for (const b of all) {
        for (const max of [0, 1, 2, 3]) {
          const distance = editDistance(a, b);
          expect(boundedEditDistance(a, b, max), `${a} ${b} ${max}`).toBe(
            distance <= max ? distance : max + 1,
          );
        }
      }
    }
  });
});
