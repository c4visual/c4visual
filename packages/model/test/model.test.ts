import {
  allElements,
  type CompanyModel,
  type DataElement,
  defaultAssetLevel,
  defaultSystemLevel,
  type ElementKey,
  elementsOfKind,
  type Interface,
  KIND_NAMESPACE,
  type LandscapeElement,
  type ModelElement,
  type Module,
  parseElementKey,
  type System,
  selectionOf,
} from "@c4visual/model";
import { describe, expect, expectTypeOf, test } from "vitest";
import {
  actor,
  asset,
  capability,
  column,
  company,
  component,
  container,
  department,
  document,
  field,
  group,
  iface,
  legalEntity,
  masterData,
  measure,
  model,
  module,
  process,
  report,
  role,
  schema,
  site,
  stage,
  system,
  table,
  transactionData,
  valueStream,
  zone,
} from "./builders";

/** A small company with one element of every kind, shaped like the example workspace. */
function sampleCompany(): CompanyModel {
  return model(
    company("muster", { name: "Muster Fertigung GmbH", description: "Komponenten" }),
    legalEntity("mf_gmbh"),
    site("werk_a", { name: "Werk A", city: "Musterstadt", legalEntity: "mf_gmbh" }),
    department("geschaeftsfuehrung"),
    department("vertrieb", { partOf: "geschaeftsfuehrung", sites: ["werk_a"], uses: ["dms"] }),
    department("einkauf", {
      partOf: "geschaeftsfuehrung",
      uses: [{ target: "dms", purpose: "Lieferantenverträge ablegen" }],
    }),
    actor("kunde", { uses: ["webshop"] }),
    system("erp", {
      category: "erp",
      owner: "it",
      sites: ["werk_a"],
      supports: ["auftragsabwicklung"],
      tags: ["geschäftskritisch"],
      properties: { lifecycle: "active" },
      relationships: [{ source: "app", target: "db", label: "liest und schreibt" }],
    }),
    module("erp.vertrieb", { supports: ["auftragsabwicklung"] }),
    container("erp.app", { technology: "Java" }),
    container("erp.db"),
    component("erp.app.api", { technology: "JAX-RS" }),
    system("crm", { category: "crm", owner: "vertrieb" }),
    system("mes", { category: "mes", owner: "produktion" }),
    system("webshop", { category: "ecommerce" }),
    system("dms", { category: "dms" }),
    system("einkauf.lieferantenbewertung", { local: true, category: "spreadsheet" }),
    zone("ot_werk_a", { site: "werk_a", level: 2 }),
    asset("sps_montage", { kind: "plc", zone: "ot_werk_a" }),
    masterData("kunde", { businessKey: "Kundennummer", owner: "vertrieb", consumers: ["webshop"] }),
    group("kunde.kontakt", { leading: "crm", maintainedBy: ["vertrieb"], consumers: ["erp"] }),
    field("kunde.nummer", { name: "Kundennummer", group: "kontakt", aliases: ["Debitorennummer"] }),
    masterData("lieferant", { leading: "erp", maintainedBy: ["einkauf"] }),
    transactionData("angebot", { origin: "crm" }),
    transactionData("kundenauftrag", { origin: "erp" }),
    iface("crm_erp_kunde", "crm", "erp", {
      protocol: "rest",
      format: "json",
      trigger: "event",
      carries: ["kunde.kontakt"],
    }),
    iface("sps_erp_direkt", "sps_montage", "erp", {
      protocol: "db",
      trigger: { schedule: "stündlich" },
      carries: ["kundenauftrag"],
    }),
    iface("einkauf.erp_bewertung", "erp", "einkauf.lieferantenbewertung", {
      local: true,
      protocol: "manual",
      carries: ["lieferant"],
    }),
    capability("vertrieb_service"),
    capability("auftragsabwicklung", { parent: "vertrieb_service" }),
    role("vertrieb.innendienst", { count: 12, uses: ["crm", "erp.vertrieb"] }),
    process("o2c", {
      department: "vertrieb",
      category: "core",
      bpmnFile: "departments/vertrieb/processes/order-to-cash.bpmn",
      capabilities: ["auftragsabwicklung"],
      lanes: [{ id: "Lane_Innendienst", role: "innendienst" }],
      steps: [
        { id: "Task_Angebot", system: "crm", reads: ["kunde"], writes: ["angebot"] },
        {
          id: "Task_Auftrag",
          system: "erp.vertrieb",
          reads: ["angebot"],
          writes: ["kundenauftrag"],
        },
      ],
    }),
    measure("auftragseingang", {
      department: "vertrieb",
      description: "Wert der bestätigten Kundenaufträge",
      unit: "EUR",
      direction: "up",
    }),
    report("auftragsbericht", {
      department: "vertrieb",
      system: "crm",
      measures: ["auftragseingang"],
      recipients: ["org:vertrieb", "role:vertrieb.innendienst"],
      trigger: { schedule: "wöchentlich" },
    }),
    schema("erp_dbo", { name: "dbo", system: "erp.db", database: "ERPDB" }),
    table("erp_dbo.kunde", { name: "KUNDE" }),
    column("erp_dbo.kunde.nummer", { name: "KUNDEN_NR" }),
    valueStream("o2c", { name: "Order-to-Cash" }),
    stage("o2c.auftrag", 0, { name: "Auftrag" }),
    document("erp_fehler", { kind: "system_guide", describes: [{ target: "element:erp" }] }),
  );
}

describe("CompanyModel", () => {
  test("is plain JSON: a round trip gives a deep-equal model", () => {
    const company = sampleCompany();
    expect(JSON.parse(JSON.stringify(company))).toStrictEqual(company);
  });

  test("serializes deterministically, in key order", () => {
    const keys = Object.keys(sampleCompany().elements);
    expect(keys).toEqual([...keys].sort());
    expect(JSON.stringify(sampleCompany())).toBe(JSON.stringify(sampleCompany()));
  });

  test("covers every element kind, each in its namespace", () => {
    const elements = allElements(sampleCompany());
    expect(new Set(elements.map((e) => e.kind))).toEqual(new Set(Object.keys(KIND_NAMESPACE)));
    for (const element of elements) {
      expect(parseElementKey(element.key)?.namespace).toBe(KIND_NAMESPACE[element.kind]);
      expect(parseElementKey(element.key)?.segments.at(-1)).toBe(element.id);
    }
  });

  test("is indexed by key, typed by namespace", () => {
    const company = sampleCompany();
    const erp = company.elements["element:erp"];
    expect(erp?.kind).toBe("system");
    expect(company.elements["element:nope"]).toBeUndefined();
    expectTypeOf(erp).toEqualTypeOf<LandscapeElement | undefined>();
    expectTypeOf(company.elements["data:kunde"]).toEqualTypeOf<DataElement | undefined>();
    expectTypeOf(company.elements["interface:x"]).toEqualTypeOf<Interface | undefined>();
    const key = "role:vertrieb.innendienst" as ElementKey;
    expectTypeOf(company.elements[key]).toEqualTypeOf<ModelElement | undefined>();
  });
});

describe("allElements and elementsOfKind", () => {
  test("return elements sorted by key", () => {
    const company = sampleCompany();
    const keys = allElements(company).map((e) => e.key);
    expect(keys).toEqual([...keys].sort());
    expect(keys).toHaveLength(Object.keys(company.elements).length);
  });

  test("filter by one or more kinds, typed accordingly", () => {
    const company = sampleCompany();
    const systems = elementsOfKind(company, "system");
    expect(systems.map((s) => s.key)).toEqual([
      "element:crm",
      "element:dms",
      "element:einkauf.lieferantenbewertung",
      "element:erp",
      "element:mes",
      "element:webshop",
    ]);
    expectTypeOf(systems).toEqualTypeOf<readonly System[]>();

    const leadingCandidates = elementsOfKind(company, "system", "module");
    expect(leadingCandidates.map((e) => e.key)).toContain("element:erp.vertrieb");
    expectTypeOf(leadingCandidates).toEqualTypeOf<readonly (System | Module)[]>();
  });

  test("do not depend on the insertion order of the index", () => {
    const company = sampleCompany();
    const reversed: CompanyModel = {
      elements: Object.fromEntries(
        Object.entries(company.elements).reverse(),
      ) as CompanyModel["elements"],
    };
    expect(allElements(reversed)).toEqual(allElements(company));
  });
});

test("selectionOf points a diagnostic at the declared identifier", () => {
  const erp = system("erp", { file: "catalog/systems.c4v", line: 4 });
  expect(selectionOf(erp.provenance)).toEqual({
    file: "catalog/systems.c4v",
    range: erp.provenance.selectionRange,
  });
});

describe("level defaults", () => {
  test("systems by category (spec §7)", () => {
    expect(defaultSystemLevel("mes")).toBe(3);
    expect(defaultSystemLevel("wms")).toBe(3);
    expect(defaultSystemLevel("scada")).toBe(2);
    expect(defaultSystemLevel("erp")).toBe(4);
    expect(defaultSystemLevel("something_else")).toBe(4);
    expect(defaultSystemLevel(undefined)).toBe(4);
  });

  test("assets by kind (spec §11)", () => {
    for (const kind of ["machine", "plc", "sensor", "robot", "agv"] as const) {
      expect(defaultAssetLevel(kind)).toBe(1);
    }
    for (const kind of ["hmi", "scada", "terminal", "gateway"] as const) {
      expect(defaultAssetLevel(kind)).toBe(2);
    }
    expect(defaultAssetLevel("other")).toBeUndefined();
    expect(defaultAssetLevel(undefined)).toBeUndefined();
  });
});
