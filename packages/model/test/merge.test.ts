import { type Diagnostic, type ElementKey, merge, type PartialModel } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  capability,
  company,
  contribution,
  department,
  iface,
  masterData,
  model,
  module,
  partialModel,
  process,
  range,
  role,
  site,
  system,
} from "./builders";

const at = (file: string, line = 0) => ({ file, range: range(line) });

describe("merge: union", () => {
  test("no partials give an empty model", () => {
    expect(merge([])).toStrictEqual({ model: { elements: {} }, diagnostics: [] });
  });

  test("unites the elements of all files, indexed in key order, with their provenance", () => {
    const result = merge([
      partialModel("catalog/systems.c4v", system("erp"), module("erp.pps", { line: 3 })),
      partialModel("catalog/organization.c4v", company("muster")),
      partialModel("catalog/capabilities.c4v", capability("produktion")),
      partialModel("departments/produktion/produktion.c4v", department("produktion")),
    ]);
    expect(result.diagnostics).toEqual([]);
    expect(result.model).toStrictEqual(
      model(
        system("erp"),
        module("erp.pps", { line: 3 }),
        company("muster"),
        capability("produktion"),
        department("produktion"),
      ),
    );
    expect(Object.keys(result.model.elements)).toEqual([
      "capability:produktion",
      "element:erp",
      "element:erp.pps",
      "org:muster",
      "org:produktion",
    ]);
    expect(result.model.elements["element:erp.pps"]?.provenance).toMatchObject({
      file: "catalog/systems.c4v",
      range: range(3),
      local: false,
    });
  });

  test("the same id in different namespaces is no duplicate", () => {
    const result = merge([
      partialModel("catalog/capabilities.c4v", capability("einkauf")),
      partialModel("catalog/systems.c4v", module("einkauf.x"), system("einkauf")),
      partialModel("departments/einkauf/einkauf.c4v", department("einkauf")),
    ]);
    expect(result.diagnostics).toEqual([]);
    expect(Object.keys(result.model.elements)).toHaveLength(4);
  });
});

describe("merge: duplicates (C4V-ID-001)", () => {
  const id001 = (key: ElementKey, file: string, source: ReturnType<typeof at>): Diagnostic => ({
    code: "C4V-ID-001",
    severity: "error",
    params: { id: key, file },
    target: key,
    source,
  });

  test("across files: the first file wins, the other declaration is reported", () => {
    const result = merge([
      partialModel("catalog/b.c4v", system("erp", { name: "ERP (b)" })),
      partialModel("catalog/a.c4v", system("erp", { name: "ERP (a)", line: 7 })),
    ]);
    expect(result.model.elements["element:erp"]?.name).toBe("ERP (a)");
    expect(result.diagnostics).toEqual([
      id001("element:erp", "catalog/a.c4v", at("catalog/b.c4v")),
    ]);
  });

  test("within a file: the first in source order wins", () => {
    const result = merge([
      partialModel(
        "catalog/systems.c4v",
        system("erp", { name: "second", line: 9 }),
        system("erp", { name: "first", line: 2 }),
      ),
    ]);
    expect(result.model.elements["element:erp"]?.name).toBe("first");
    expect(result.diagnostics).toEqual([
      id001("element:erp", "catalog/systems.c4v", at("catalog/systems.c4v", 9)),
    ]);
  });

  test("every further declaration is reported against the first one", () => {
    const result = merge([
      partialModel("catalog/c.c4v", iface("x", "erp", "mes", { carries: ["material"] })),
      partialModel("catalog/a.c4v", iface("x", "erp", "mes")),
      partialModel("catalog/b.c4v", iface("x", "mes", "erp")),
    ]);
    expect(result.model.elements["interface:x"]?.provenance.file).toBe("catalog/a.c4v");
    expect(result.diagnostics).toEqual([
      id001("interface:x", "catalog/a.c4v", at("catalog/b.c4v")),
      id001("interface:x", "catalog/a.c4v", at("catalog/c.c4v")),
    ]);
  });

  test("different kinds in one namespace collide: a site and a department", () => {
    const result = merge([
      partialModel("departments/werk_a/werk_a.c4v", department("werk_a")),
      partialModel("catalog/organization.c4v", site("werk_a")),
    ]);
    expect(result.model.elements["org:werk_a"]?.kind).toBe("site");
    expect(result.diagnostics).toEqual([
      id001("org:werk_a", "catalog/organization.c4v", at("departments/werk_a/werk_a.c4v")),
    ]);
  });

  test("parts of a duplicated element are only reported when they collide too", () => {
    const result = merge([
      partialModel("catalog/a.c4v", system("erp"), module("erp.pps", { line: 1 })),
      partialModel("catalog/b.c4v", system("erp"), module("erp.fibu", { line: 1 })),
    ]);
    expect(result.diagnostics.map((d) => d.target)).toEqual(["element:erp"]);
    expect(result.model.elements["element:erp.fibu"]?.provenance.file).toBe("catalog/b.c4v");
  });

  test("department-scoped duplicates: two roles with the same path", () => {
    const result = merge([
      partialModel("departments/einkauf/einkauf.c4v", department("einkauf")),
      partialModel("departments/einkauf/a.c4v", role("einkauf.einkaeufer")),
      partialModel("departments/einkauf/b.c4v", role("einkauf.einkaeufer")),
    ]);
    expect(result.diagnostics).toEqual([
      id001(
        "role:einkauf.einkaeufer",
        "departments/einkauf/a.c4v",
        at("departments/einkauf/b.c4v"),
      ),
    ]);
  });
});

describe("merge: department declarations and contributions", () => {
  const file003 = (department: ElementKey<"org">, source: ReturnType<typeof at>): Diagnostic => ({
    code: "C4V-FILE-003",
    severity: "error",
    params: { department },
    target: department,
    source,
  });

  test("a department declared twice is C4V-FILE-003, not C4V-ID-001", () => {
    const result = merge([
      partialModel("departments/einkauf/zwei.c4v", department("einkauf", { name: "Einkauf 2" })),
      partialModel("departments/einkauf/einkauf.c4v", department("einkauf", { name: "Einkauf" })),
    ]);
    expect(result.model.elements["org:einkauf"]?.name).toBe("Einkauf");
    expect(result.diagnostics).toEqual([
      file003("org:einkauf", at("departments/einkauf/zwei.c4v")),
    ]);
  });

  test("contributions add uses after the declaration's, in file order", () => {
    const result = merge([
      partialModel(
        "departments/vertrieb/b.c4v",
        contribution("vertrieb", { uses: ["erp"] }),
        role("vertrieb.innendienst", { line: 2, uses: ["crm"] }),
      ),
      partialModel(
        "departments/vertrieb/vertrieb.c4v",
        department("vertrieb", {
          name: "Vertrieb",
          partOf: "gf",
          sites: ["werk_a"],
          uses: ["crm"],
        }),
      ),
      partialModel(
        "departments/vertrieb/a.c4v",
        contribution("vertrieb", { uses: [{ target: "dms", purpose: "Angebote ablegen" }] }),
        system("vertrieb.preise", { local: true, line: 4 }),
      ),
    ]);
    expect(result.diagnostics).toEqual([]);
    expect(result.model.elements["org:vertrieb"]).toStrictEqual(
      department("vertrieb", {
        name: "Vertrieb",
        partOf: "gf",
        sites: ["werk_a"],
        uses: ["crm", { target: "dms", purpose: "Angebote ablegen" }, "erp"],
      }),
    );
    // Children of contribution blocks are elements of their own, with their file as provenance.
    expect(result.model.elements["role:vertrieb.innendienst"]?.provenance.file).toBe(
      "departments/vertrieb/b.c4v",
    );
    expect(result.model.elements["element:vertrieb.preise"]?.provenance).toMatchObject({
      file: "departments/vertrieb/a.c4v",
      department: "org:vertrieb",
      local: true,
    });
  });

  test("contributions setting declaration attributes are C4V-FILE-004, one per keyword", () => {
    const declaration = department("einkauf", { name: "Einkauf", partOf: "gf", tags: ["a"] });
    const result = merge([
      partialModel("departments/einkauf/einkauf.c4v", declaration),
      partialModel(
        "departments/einkauf/mehr.c4v",
        contribution("einkauf", {
          line: 5,
          partOf: "vertrieb",
          sites: ["werk_b"],
          description: "anders",
          tags: ["b"],
          url: "https://example.invalid",
          properties: { lifecycle: "active" },
          uses: ["dms"],
        }),
      ),
    ]);
    expect(result.diagnostics.map((d) => d.params.keyword)).toEqual([
      "description",
      "partOf",
      "properties",
      "sites",
      "tags",
      "url",
    ]);
    expect(result.diagnostics[0]).toStrictEqual({
      code: "C4V-FILE-004",
      severity: "error",
      params: { department: "org:einkauf", keyword: "description" },
      target: "org:einkauf",
      source: at("departments/einkauf/mehr.c4v", 5),
    });
    // The declaration's attributes stay; the contribution's uses still count.
    expect(result.model.elements["org:einkauf"]).toStrictEqual({
      ...declaration,
      uses: [{ target: "element:dms" }],
    });
  });

  test("a contribution with only children and uses is fine", () => {
    const result = merge([
      partialModel("departments/it/it.c4v", department("it")),
      partialModel("departments/it/more.c4v", contribution("it", { uses: ["erp"] })),
      partialModel("departments/it/empty.c4v", contribution("it")),
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  test("contributions to a department that is never declared are C4V-FILE-003 each", () => {
    const result = merge([
      partialModel("departments/qs/b.c4v", contribution("qs", { uses: ["erp"] })),
      partialModel(
        "departments/qs/a.c4v",
        contribution("qs", { partOf: "gf" }),
        role("qs.pruefer", { line: 1 }),
      ),
    ]);
    expect(result.diagnostics).toEqual([
      file003("org:qs", at("departments/qs/a.c4v")),
      file003("org:qs", at("departments/qs/b.c4v")),
    ]);
    expect(Object.keys(result.model.elements)).toEqual(["role:qs.pruefer"]);
  });

  test("a contribution to a key held by another org element is never declared", () => {
    const result = merge([
      partialModel("catalog/organization.c4v", site("werk_a")),
      partialModel("departments/werk_a/werk_a.c4v", contribution("werk_a", { uses: ["erp"] })),
    ]);
    expect(result.diagnostics).toEqual([
      file003("org:werk_a", at("departments/werk_a/werk_a.c4v")),
    ]);
    expect(result.model.elements["org:werk_a"]).toStrictEqual(site("werk_a"));
  });
});

describe("merge: determinism", () => {
  const partials: readonly PartialModel[] = [
    partialModel("catalog/organization.c4v", company("muster"), site("werk_a", { line: 2 })),
    partialModel(
      "catalog/systems.c4v",
      system("erp", { owner: "it" }),
      module("erp.pps", { line: 1 }),
      system("crm", { line: 5 }),
      system("erp", { name: "ERP again", line: 9 }),
    ),
    partialModel(
      "catalog/systems-2.c4v",
      system("erp", { name: "ERP elsewhere" }),
      system("mes", { line: 3 }),
    ),
    partialModel("catalog/masterdata.c4v", masterData("material", { leading: "erp" })),
    partialModel(
      "departments/einkauf/einkauf.c4v",
      department("einkauf", { name: "Einkauf", uses: ["dms"] }),
      role("einkauf.einkaeufer", { line: 1, uses: ["erp"] }),
      system("einkauf.bewertung", { local: true, line: 4 }),
    ),
    partialModel(
      "departments/einkauf/p2p.c4v",
      contribution("einkauf", { uses: ["erp"], tags: ["x"] }),
      process("p2p", { department: "einkauf", line: 1, steps: [{ id: "a", system: "erp" }] }),
    ),
    partialModel("departments/einkauf/zz.c4v", contribution("einkauf", { uses: ["crm"] })),
    partialModel("departments/einkauf/zweite.c4v", department("einkauf", { name: "Doppelt" })),
    partialModel("departments/qs/qs.c4v", contribution("qs", { uses: ["erp"] })),
  ];

  test("shuffled partials, elements and contributions give a deep-equal result", () => {
    const expected = merge(partials);
    expect(expected.diagnostics.map((d) => d.code)).toEqual([
      "C4V-ID-001",
      "C4V-ID-001",
      "C4V-FILE-004",
      "C4V-FILE-003",
      "C4V-FILE-003",
    ]);
    const random = seededRandom(42);
    for (let run = 0; run < 25; run++) {
      const shuffled = shuffle(partials, random).map((partial) => ({
        ...partial,
        elements: shuffle(partial.elements, random),
        contributions: shuffle(partial.contributions, random),
      }));
      const result = merge(shuffled);
      expect(result).toStrictEqual(expected);
      expect(JSON.stringify(result)).toBe(JSON.stringify(expected));
    }
  });

  test("merging twice gives the same result and leaves the input untouched", () => {
    const before = JSON.stringify(partials);
    expect(merge(partials)).toStrictEqual(merge(partials));
    expect(JSON.stringify(partials)).toBe(before);
  });
});

/** Mulberry32: a tiny deterministic PRNG, so the test shuffles the same way on every run. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}
