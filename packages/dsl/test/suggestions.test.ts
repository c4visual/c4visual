import { describe, expect, test } from "vitest";
import { compareStrings } from "../src/names.js";
import {
  boundedEditDistance,
  closestCandidate,
  editDistance,
  isLowerSnakeCase,
  toLowerSnakeCase,
} from "../src/suggestions.js";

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
    const limit = Math.max(1, Math.floor(written.length * 0.4));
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
  function words(count: number, seed: number): string[] {
    let state = seed;
    const next = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state;
    };
    const letters = "abAB.";
    return Array.from({ length: count }, () => {
      const length = 1 + (next() % 7);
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
