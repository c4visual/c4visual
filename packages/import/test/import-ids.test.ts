import { DSL_RESERVED_WORDS, SOFT_KEYWORDS } from "@c4visual/model";
import { expect, test } from "vitest";
import { isImportId } from "../src/index";
import { openValue } from "../src/values";

// What an ID cell must hold (ADR-0032): a DSL identifier that is no reserved word (spec §2).

test("an ID cell takes an identifier, never a reserved word", () => {
  expect(isImportId("erp_2")).toBe(true);
  expect(isImportId("_intern")).toBe(true);
  for (const value of ["2erp", "mein-erp", "Stückliste", ""]) {
    expect(isImportId(value), value).toBe(false);
  }
  for (const word of DSL_RESERVED_WORDS) expect(isImportId(word), word).toBe(false);
});

test("the soft keywords of spec 1.1 and 1.2 are ids", () => {
  for (const word of SOFT_KEYWORDS) expect(isImportId(word), word).toBe(true);
});

test("open values take the keywords of the grammar's Value", () => {
  for (const word of ["manual", "count", "site", "legalEntity"]) {
    expect(openValue("systemCategory", word), word).toBe(word);
  }
});
