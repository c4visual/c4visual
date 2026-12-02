import { describe, expect, test } from "vitest";
import {
  asset,
  contribution,
  department,
  group,
  iface,
  masterData,
  model,
  module,
  partialModel,
  process,
  range,
  role,
  system,
} from "./builders";

describe("element builders", () => {
  test("fill keys, ids, names, defaults and catalog provenance", () => {
    expect(system("mes", { category: "mes" })).toStrictEqual({
      kind: "system",
      key: "element:mes",
      id: "mes",
      name: "mes",
      tags: [],
      properties: {},
      category: "mes",
      level: 3,
      sites: [],
      supports: [],
      external: false,
      relationships: [],
      provenance: {
        file: "catalog/systems.c4v",
        range: range(0),
        selectionRange: range(0),
        local: false,
      },
    });
  });

  test("derive parents of parts from the dot path", () => {
    expect(module("erp.pps").parent).toBe("element:erp");
    expect(group("material.dispo", { leading: "erp" })).toMatchObject({
      key: "data:material.dispo",
      id: "dispo",
      parent: "data:material",
      leadingSystems: ["element:erp"],
    });
    expect(() => module("pps")).toThrow(/dot path/);
  });

  test("resolve references in the namespace of their position, or take full keys", () => {
    const md = masterData("material", {
      owner: "produktion",
      leading: ["erp", "element:plm"],
      maintainedBy: ["produktion"],
      consumers: ["mes", "erp.pps"],
    });
    expect(md.owner).toBe("org:produktion");
    expect(md.leadingSystems).toEqual(["element:erp", "element:plm"]);
    expect(md.consumers).toEqual(["element:mes", "element:erp.pps"]);
    expect(() => masterData("x", { owner: "element:erp" })).toThrow(/namespace "org"/);
  });

  test("map DSL statements to model fields", () => {
    expect(asset("cnc_01", { kind: "machine" })).toMatchObject({ assetKind: "machine", level: 1 });
    expect(masterData("kunde", { businessKey: "Kundennummer" }).businessKey).toBe("Kundennummer");
    expect(iface("a_b", "a", "b", { trigger: { schedule: "nächtlich" } }).trigger).toEqual({
      kind: "schedule",
      schedule: "nächtlich",
    });
  });

  test("declare local elements in the department of the first path segment", () => {
    const tool = system("einkauf.lieferantenbewertung", { local: true });
    expect(tool.key).toBe("element:einkauf.lieferantenbewertung");
    expect(tool.owner).toBe("org:einkauf");
    expect(tool.provenance).toMatchObject({
      file: "departments/einkauf/einkauf.c4v",
      department: "org:einkauf",
      local: true,
    });
    expect(
      iface("einkauf.erp_bewertung", "erp", "einkauf.lieferantenbewertung", { local: true }),
    ).toMatchObject({ owner: "org:einkauf", target: "element:einkauf.lieferantenbewertung" });
    expect(() => system("lieferantenbewertung", { local: true })).toThrow(/department-scoped/);
  });

  test("put departments, roles and processes into their department folder", () => {
    expect(department("einkauf").provenance).toMatchObject({
      file: "departments/einkauf/einkauf.c4v",
      department: "org:einkauf",
      local: false,
    });
    expect(role("vertrieb.innendienst")).toMatchObject({
      key: "role:vertrieb.innendienst",
      department: "org:vertrieb",
      provenance: { department: "org:vertrieb", local: false },
    });
  });

  test("resolve bare relationship endpoints to parts of their system", () => {
    const erp = system("erp", {
      line: 3,
      relationships: [
        { source: "app", target: "db", label: "liest" },
        { source: "erp.app", target: "element:crm" },
      ],
    });
    expect(erp.relationships).toMatchObject([
      { source: "element:erp.app", target: "element:erp.db", label: "liest" },
      { source: "element:erp.app", target: "element:crm" },
    ]);
    expect(erp.relationships[0]?.provenance).toEqual(erp.provenance);
  });

  test("give steps and lanes the process provenance and resolve bare roles in its department", () => {
    const p2p = process("p2p", {
      department: "einkauf",
      line: 10,
      lanes: [{ id: "Lane_Lager", role: "logistik.lager" }],
      steps: [
        { id: "bestellen", name: "Bestellung anlegen", role: "einkaeufer", line: 11 },
        { id: "freigabe", name: "Freigeben", manual: true, actor: "lieferant" },
        { id: "buchen", name: "Buchen", department: "logistik" },
      ],
    });
    expect(p2p.lanes[0]?.performer).toBe("role:logistik.lager");
    expect(p2p.steps.map((s) => s.performer)).toEqual([
      "role:einkauf.einkaeufer",
      "element:lieferant",
      "org:logistik",
    ]);
    expect(p2p.steps[0]?.provenance).toEqual({
      ...p2p.provenance,
      range: range(11),
      selectionRange: range(11),
    });
    expect(p2p.steps[1]?.provenance.range).toEqual(range(10));
    expect(() =>
      process("x", { department: "einkauf", steps: [{ id: "s", role: "a", actor: "b" }] }),
    ).toThrow(/at most one/);
    expect(() => process("x", { department: "einkauf", lanes: [{ id: "L" }] })).toThrow(/needs a/);
  });
});

describe("model", () => {
  test("indexes elements in key order", () => {
    const company = model(system("mes"), [system("erp"), module("erp.pps")]);
    expect(Object.keys(company.elements)).toEqual([
      "element:erp",
      "element:erp.pps",
      "element:mes",
    ]);
  });

  test("rejects duplicate keys", () => {
    expect(() => model(system("erp"), system("erp"))).toThrow(/Duplicate key element:erp/);
  });
});

describe("partialModel", () => {
  test("keeps source order and duplicates, and moves everything into the file", () => {
    const file = "departments/einkauf/more.c4v";
    const partial = partialModel(
      file,
      system("einkauf.tool", { local: true }),
      system("einkauf.tool", { local: true, line: 9 }),
      process("p2p", { department: "einkauf", steps: [{ id: "s", name: "S" }] }),
      contribution("einkauf", { uses: ["dms"] }),
    );
    expect(partial.file).toBe(file);
    expect(partial.elements.map((e) => e.key)).toEqual([
      "element:einkauf.tool",
      "element:einkauf.tool",
      "process:p2p",
    ]);
    expect(partial.elements.every((e) => e.provenance.file === file)).toBe(true);
    const p2p = partial.elements[2];
    expect(p2p?.kind === "process" && p2p.steps[0]?.provenance.file).toBe(file);
    expect(partial.contributions).toStrictEqual([
      {
        department: "org:einkauf",
        sites: [],
        uses: [{ target: "element:dms" }],
        tags: [],
        properties: {},
        provenance: {
          file,
          range: range(0),
          selectionRange: range(0),
          department: "org:einkauf",
          local: false,
        },
      },
    ]);
  });

  test("contributions default to their own file in the department folder", () => {
    expect(contribution("einkauf").provenance.file).toBe("departments/einkauf/contribution.c4v");
  });
});
