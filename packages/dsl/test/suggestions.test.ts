import { describe, expect, test } from "vitest";
import {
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
    ["_x", "x"],
    ["_1", undefined],
  ])("%s → %s", (id, expected) => {
    expect(isLowerSnakeCase(id)).toBe(false);
    expect(toLowerSnakeCase(id)).toBe(expected);
  });
});
