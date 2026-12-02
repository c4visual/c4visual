import {
  DSL_RESERVED_WORDS,
  SOFT_KEYWORDS,
  SUGGESTED_ID_MAX_LENGTH,
  suggestId,
  suggestionCandidates,
  transliterate,
} from "@c4visual/model";
import { expect, test } from "vitest";

// `suggestId` is compiler-free: the server's spreadsheet import suggests the ids the `dsl`
// planners would. `packages/dsl/test/suggest-id.test.ts` covers it in depth through the `dsl`
// re-export, with every suggestion linked as an identifier.

test("a lower_snake_case id from a display name, transliterated", () => {
  expect(suggestId("Einkäufer/in")).toBe("einkaeufer_in");
  expect(suggestId("CAD-System (3D)")).toBe("cad_system_3d");
  expect(suggestId("3D-Druck", new Set(), "system")).toBe("system_3d_druck");
  expect(suggestId("!!!", new Set(), "data")).toBe("data");
  expect(suggestId("x".repeat(100)).length).toBe(SUGGESTED_ID_MAX_LENGTH);
});

test("taken ids and the reserved words get a suffix", () => {
  expect(suggestId("ERP", new Set(["erp", "erp_2"]))).toBe("erp_3");
  expect(suggestId("ERP", (id) => id === "erp")).toBe("erp_2");
  // A lowercase reserved word as it is (`legalEntity` lowercases to the free `legalentity`).
  for (const word of DSL_RESERVED_WORDS.filter((word) => word === word.toLowerCase())) {
    expect(suggestId(word)).toBe(`${word}_2`);
  }
  expect(() => suggestId("x", new Set(), "3d")).toThrow();
});

test("suggestionCandidates are the ids suggestId tries, reserved words left out", () => {
  expect(suggestionCandidates("ERP")).toEqual(["erp"]);
  expect(suggestionCandidates("ERP", new Set(["erp", "erp_2"]))).toEqual(["erp", "erp_2", "erp_3"]);
  // `key` is a reserved word: the sequence starts at `key_2` and goes on from the plain base.
  expect(suggestionCandidates("Key")).toEqual(["key_2"]);
  expect(suggestionCandidates("Key", new Set(["key_2"]), "field")).toEqual(["key_2", "key_3"]);
  expect(suggestId("Key", new Set(["key_2"]), "field")).toBe("key_3");
  expect(() => suggestionCandidates("x", new Set(), "3d")).toThrow();
});

test("a soft keyword is an id as it is: no reserved word (spec §2)", () => {
  for (const word of SOFT_KEYWORDS.filter((word) => word === word.toLowerCase())) {
    expect(suggestId(word)).toBe(word);
    expect(suggestId(word, new Set([word]))).toBe(`${word}_2`);
  }
  expect(suggestId("Bericht", new Set(), "report")).toBe("bericht");
  expect(suggestId("Field")).toBe("field");
  // The words spec 1.2 adds.
  expect(suggestId("Tabelle", new Set(), "table")).toBe("tabelle");
  expect(suggestId("Schema")).toBe("schema");
});

test("transliterate writes letters in ASCII and keeps case and other characters", () => {
  expect(transliterate("Stückliste")).toBe("Stueckliste");
  expect(transliterate("ÄÖÜ äöü ß ẞ")).toBe("AeOeUe aeoeue ss SS");
  expect(transliterate("Café Øre")).toBe("Cafe Ore");
  expect(transliterate("ERP-System (alt)")).toBe("ERP-System (alt)");
  expect(transliterate("日本")).toBe("日本");
});

test("decomposed umlauts (NFD) are transliterated as composed ones", () => {
  const decomposed = "Stückliste Einkäufer/in".normalize("NFD");
  expect(decomposed).not.toBe("Stückliste Einkäufer/in");
  expect(transliterate(decomposed)).toBe("Stueckliste Einkaeufer/in");
  expect(suggestId("Einkäufer/in".normalize("NFD"))).toBe("einkaeufer_in");
});

test("compatibility forms (ligatures, fullwidth letters) are written plainly (NFKC)", () => {
  expect(transliterate("ﬁnanz ＡＧ")).toBe("finanz AG");
  expect(suggestId("ﬁnanz ＡＧ")).toBe("finanz_ag");
  expect(suggestId("Ｍüller")).toBe("mueller");
});
