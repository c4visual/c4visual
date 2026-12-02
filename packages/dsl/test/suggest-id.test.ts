import { describe, expect, test } from "vitest";
import { linkWorkspace, reservedWords, SUGGESTED_ID_MAX_LENGTH, suggestId } from "../src/index.js";
import { isLowerSnakeCase } from "../src/suggestions.js";

describe("suggestId", () => {
  test("transliterates umlauts and ß, drops other accents", () => {
    expect(suggestId("Einkäufer/in")).toBe("einkaeufer_in");
    expect(suggestId("Stückliste")).toBe("stueckliste");
    expect(suggestId("Öffentlichkeitsarbeit")).toBe("oeffentlichkeitsarbeit");
    expect(suggestId("Übergabe")).toBe("uebergabe");
    expect(suggestId("Maßnahmen")).toBe("massnahmen");
    expect(suggestId("Café Crème")).toBe("cafe_creme");
    expect(suggestId("Łódź Søndergård")).toBe("lodz_sondergard");
  });

  test("writes lower_snake_case: one _ per run of other characters, no camel-case split", () => {
    expect(suggestId("Vertriebsinnendienst")).toBe("vertriebsinnendienst");
    expect(suggestId("ERP-System (alt)")).toBe("erp_system_alt");
    expect(suggestId("  Lager -- Nord  ")).toBe("lager_nord");
    expect(suggestId("Lieferantenbewertung.xlsx")).toBe("lieferantenbewertung_xlsx");
    expect(suggestId("SharePoint")).toBe("sharepoint");
    expect(suggestId("SAP S/4HANA")).toBe("sap_s_4hana");
    expect(suggestId("Werk_2")).toBe("werk_2");
  });

  test("puts the prefix in front of a leading digit and uses it for a name without letters", () => {
    expect(suggestId("3D-Druck")).toBe("id_3d_druck");
    expect(suggestId("3D-Druck", new Set(), "role")).toBe("role_3d_druck");
    expect(suggestId("2. Schicht", new Set(), "role")).toBe("role_2_schicht");
    expect(suggestId("—", new Set(), "fallback")).toBe("fallback");
    // A reserved prefix gets a suffix like any reserved word.
    expect(suggestId("—", new Set(), "role")).toBe("role_2");
    expect(suggestId("")).toBe("id");
    expect(suggestId("日本語")).toBe("id");
  });

  test("appends _2, _3, … to taken ids and reserved words", () => {
    expect(suggestId("Einkäufer", new Set(["einkaeufer"]))).toBe("einkaeufer_2");
    expect(suggestId("Einkäufer", new Set(["einkaeufer", "einkaeufer_2"]))).toBe("einkaeufer_3");
    expect(
      suggestId("Einkäufer", (id) => id.startsWith("einkaeufer") && id !== "einkaeufer_4"),
    ).toBe("einkaeufer_4");
    expect(suggestId("System")).toBe("system_2");
    expect(suggestId("Role", new Set(["role_2"]))).toBe("role_3");
    expect(suggestId("", new Set(["role_2"]), "role")).toBe("role_3");
  });

  test("shortens long names at a word boundary", () => {
    const long = "Abteilung für die strategische Planung und Steuerung der weltweiten Lieferketten";
    const id = suggestId(long);
    expect(id.length).toBeLessThanOrEqual(SUGGESTED_ID_MAX_LENGTH);
    expect(id).toBe("abteilung_fuer_die_strategische_planung_und_steuerung_der");
    const word = "x".repeat(100);
    expect(suggestId(word)).toBe("x".repeat(SUGGESTED_ID_MAX_LENGTH));
  });

  test("is deterministic and refuses a prefix that is no identifier", () => {
    expect(suggestId("Einkäufer/in")).toBe(suggestId("Einkäufer/in"));
    expect(() => suggestId("x", new Set(), "1x")).toThrow("no identifier");
  });

  test("every suggestion is a lower_snake_case identifier that is no reserved word", async () => {
    const names = [
      "Einkäufer/in",
      "3D-Druck",
      "System",
      "Ä",
      "_",
      "a__b",
      "ERP 2",
      ...[...reservedWords()].map((word) => word.toUpperCase()),
    ];
    for (const name of names) {
      const id = suggestId(name, new Set(), "role");
      expect(isLowerSnakeCase(id), `${name} → ${id}`).toBe(true);
      expect(reservedWords().has(id), `${name} → ${id}`).toBe(false);
    }
    // And it parses as a declaration's id.
    const source = names
      .map((name, index) => `system ${suggestId(name, new Set(), "role")}_${index} "${index}" {}`)
      .join("\n");
    const linked = await linkWorkspace([["catalog/ids.c4v", source]]);
    expect(linked.diagnostics).toEqual([]);
  });
});
