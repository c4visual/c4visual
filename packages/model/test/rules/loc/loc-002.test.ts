import { describe, expect, test } from "vitest";
import {
  loc002,
  MIN_CONTAINED_LENGTH,
  MIN_CONTAINED_SIMILARITY,
  nameSimilarity,
  normalizeName,
  SIMILARITY_THRESHOLD,
} from "../../../src/rules/loc/loc-002";
import { iface, masterData, model, range, system, transactionData } from "../../builders";

/** Catalog systems of the example workspace. */
const catalog = [
  system("erp", { name: "ERP" }),
  system("crm", { name: "CRM" }),
  system("plm", { name: "PLM" }),
  system("cad", { name: "CAD" }),
  system("mes", { name: "MES" }),
  system("wms", { name: "Lagerverwaltung (LVS)" }),
  system("dms", { name: "DMS" }),
  system("edi", { name: "EDI-Konverter" }),
  system("webshop", { name: "Ersatzteil-Webshop" }),
  system("speditionsportal", { name: "Speditionsportal" }),
];

describe("nameSimilarity", () => {
  test("thresholds are documented constants", () => {
    expect([SIMILARITY_THRESHOLD, MIN_CONTAINED_LENGTH, MIN_CONTAINED_SIMILARITY]).toEqual([
      0.8, 4, 0.5,
    ]);
  });

  test("normalizes case, umlauts, diacritics, punctuation and spaces", () => {
    expect(normalizeName("Lagerverwaltung (LVS)")).toBe("lagerverwaltunglvs");
    expect(normalizeName("Stückliste")).toBe("stueckliste");
    expect(normalizeName("Größe")).toBe("groesse");
    expect(normalizeName("Ärger ÖL Übung")).toBe("aergeroeluebung");
    expect(normalizeName("Café")).toBe("cafe");
    expect(normalizeName("Café")).toBe("cafe");
    expect(normalizeName("erp_mes_fa")).toBe("erpmesfa");
    expect(nameSimilarity("Stückliste", "stueckliste")).toBe(1);
  });

  test("similar: at least 0.8 after normalization", () => {
    expect(nameSimilarity("Schichtplan", "Schichtplaen")).toBeCloseTo(1 - 1 / 12);
    expect(nameSimilarity("Speditionsportal", "Speditions-Portal")).toBe(1);
    expect(nameSimilarity("Lieferantenbewertung", "Lieferantenbewertungen")).toBeCloseTo(
      1 - 2 / 22,
    );
  });

  test("contained names of four or more characters count from 0.5", () => {
    expect(nameSimilarity("Lagerverwaltung", "Lagerverwaltung (LVS)")).toBeCloseTo(15 / 18);
    expect(nameSimilarity("Lieferantenbewertung", "Lieferantenbewertung.xlsx")).toBeCloseTo(
      20 / 24,
    );
    expect(nameSimilarity("Schichtplan", "Schichtplanung")).toBeCloseTo(11 / 14);
    // Contained, but less than half of the longer name.
    expect(nameSimilarity("Webshop", "Webshop-Preisliste.xlsx")).toBe(0);
  });

  test("short names only match themselves", () => {
    expect(nameSimilarity("ERP", "erp")).toBe(1);
    expect(nameSimilarity("ERP", "ERX")).toBe(0);
    expect(nameSimilarity("MES", "WMS")).toBe(0);
    expect(nameSimilarity("CRM", "CRM-Export")).toBe(0);
    expect(nameSimilarity("ERP", "ERP2")).toBe(0);
  });

  test("unrelated or empty names are not similar", () => {
    expect(nameSimilarity("Schichtplan", "Lieferantenbewertung")).toBe(0);
    expect(nameSimilarity("", "")).toBe(0);
    expect(nameSimilarity("---", "ERP")).toBe(0);
  });

  test("gives the full Levenshtein comparison's answer, also where it stops early", () => {
    // The comparison as first written: a full distance, then the thresholds.
    const reference = (a: string, b: string): number => {
      const x = normalizeName(a);
      const y = normalizeName(b);
      if (x === "" || y === "") return 0;
      const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
      let previous = Array.from({ length: longer.length + 1 }, (_, j) => j);
      for (let i = 1; i <= shorter.length; i++) {
        const current = [i];
        for (let j = 1; j <= longer.length; j++) {
          const substitute = (previous[j - 1] ?? 0) + (shorter[i - 1] === longer[j - 1] ? 0 : 1);
          current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, substitute);
        }
        previous = current;
      }
      const similarity = 1 - (previous[longer.length] ?? 0) / longer.length;
      if (similarity >= SIMILARITY_THRESHOLD) return similarity;
      const contained = shorter.length >= MIN_CONTAINED_LENGTH && longer.includes(shorter);
      return contained && similarity >= MIN_CONTAINED_SIMILARITY ? similarity : 0;
    };
    // A fixed pseudo-random sequence over a small alphabet, so near misses are common.
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    const word = () =>
      Array.from({ length: 1 + (next() % 24) }, () => "abcde"[next() % 5]).join("");
    for (let round = 0; round < 3000; round++) {
      const a = word();
      // Half the pairs are an edit or two away from each other.
      const b =
        round % 2 === 0
          ? word()
          : `${a.slice(0, next() % (a.length + 1))}${"abcde"[next() % 5]}${a.slice(next() % (a.length + 1))}`;
      expect(nameSimilarity(a, b), `${a} / ${b}`).toBe(reference(a, b));
    }
  });
});

describe("C4V-LOC-002: local element looks like a catalog element", () => {
  test("a local system named like a catalog system is a warning", () => {
    const local = system("einkauf.lvs", {
      local: true,
      name: "Lagerverwaltung",
      line: 8,
    });
    expect(loc002.check(model(catalog, local))).toStrictEqual([
      {
        code: "C4V-LOC-002",
        severity: "warning",
        params: { element: "element:einkauf.lvs", catalogElement: "element:wms" },
        target: "element:einkauf.lvs",
        source: { file: "departments/einkauf/einkauf.c4v", range: range(8) },
      },
    ]);
  });

  test("the same id as a catalog element is similar", () => {
    const local = system("vertrieb.crm", { local: true, name: "Kundenliste" });
    expect(loc002.check(model(catalog, local)).map((d) => d.params.catalogElement)).toEqual([
      "element:crm",
    ]);
  });

  test("the example's local systems are not similar to any catalog system", () => {
    const findings = loc002.check(
      model(
        catalog,
        system("einkauf.lieferantenbewertung", {
          local: true,
          name: "Lieferantenbewertung.xlsx",
          category: "spreadsheet",
        }),
        system("produktion.schichtplan", {
          local: true,
          name: "Schichtplan.xlsx",
          category: "spreadsheet",
        }),
      ),
    );
    expect(findings).toEqual([]);
  });

  test("only the same kind is compared", () => {
    const findings = loc002.check(
      model(
        system("material", { name: "Materialstamm" }),
        masterData("material", { name: "Materialstamm", leading: "erp" }),
        transactionData("einkauf.materialstamm", { local: true, name: "Materialstamm" }),
      ),
    );
    expect(findings).toEqual([]);
  });

  test("local master data is compared with catalog master data", () => {
    const findings = loc002.check(
      model(
        masterData("lieferant", { name: "Lieferantenstamm" }),
        masterData("einkauf.lieferanten", { local: true, name: "Lieferantenstamm (Excel)" }),
      ),
    );
    expect(findings.map((d) => d.params.catalogElement)).toEqual(["data:lieferant"]);
  });

  test("local interfaces only match catalog interfaces between the same endpoints", () => {
    const catalogInterfaces = [
      iface("erp_mes_fa", "erp", "mes", { name: "Fertigungsaufträge" }),
      iface("cad_plm", "cad", "plm", { name: "CAD-Integration", bidirectional: true }),
    ];
    const findings = loc002.check(
      model(
        catalogInterfaces,
        iface("produktion.fa", "erp", "mes", { local: true, name: "Fertigungsauftraege" }),
        iface("produktion.fa_tool", "produktion.tool", "mes", {
          local: true,
          name: "Fertigungsaufträge",
        }),
        iface("produktion.fa_rueck", "mes", "erp", { local: true, name: "Fertigungsaufträge" }),
        iface("konstruktion.cad", "plm", "cad", { local: true, name: "CAD Integration" }),
      ),
    );
    expect(findings.map((d) => d.params)).toEqual([
      { element: "interface:konstruktion.cad", catalogElement: "interface:cad_plm" },
      { element: "interface:produktion.fa", catalogElement: "interface:erp_mes_fa" },
    ]);
  });

  test("names the most similar catalog element; ties go to the smallest key", () => {
    const findings = loc002.check(
      model(
        system("schichtplanung", { name: "Schichtplanung" }),
        system("schichtplan", { name: "Schichtplan" }),
        system("b_tool", { name: "Wartungsplaner" }),
        system("a_tool", { name: "Wartungsplaner" }),
        system("produktion.schichtplan", { local: true, name: "Schichtplan.xlsx" }),
        system("produktion.wartung", { local: true, name: "Wartungsplaner" }),
      ),
    );
    expect(findings.map((d) => d.params)).toEqual([
      { element: "element:produktion.schichtplan", catalogElement: "element:schichtplan" },
      { element: "element:produktion.wartung", catalogElement: "element:a_tool" },
    ]);
  });

  test("many local and catalog elements stay fast", () => {
    const names = Array.from({ length: 1500 }, (_, i) => `Fachanwendung Nummer ${i * 7919}`);
    const many = model(
      ...names.map((name, i) => system(`katalog_${i}`, { name })),
      ...names
        .slice(0, 300)
        .map((name, i) => system(`vertrieb.lokal_${i}`, { name: `${name} Kopie`, local: true })),
    );
    const found = loc002.check(many);
    expect(found).toHaveLength(300);
    expect(found.find((d) => d.target === "element:vertrieb.lokal_105")?.params).toEqual({
      element: "element:vertrieb.lokal_105",
      catalogElement: "element:katalog_105",
    });
  });
});
