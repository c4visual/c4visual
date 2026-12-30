import {
  type CompanyModel,
  currencyCode,
  currencyOf,
  DEFAULT_CURRENCY,
  isIsoDate,
  monthsBefore,
  type PropertyScale,
  portfolioDateFindings,
  portfolioFields,
  portfolioValue,
  portfolioValueOrder,
  processOwner,
  WELL_KNOWN_PROPERTIES,
  WELL_KNOWN_PROPERTY_KEYS,
  wellKnownProperty,
  wellKnownValue,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { asset, capability, department, model, module, process, range, system } from "./builders";

// The well-known property keys (spec §5, ADR-0009 update): one table in the model, typed
// by convention. The date-relative findings take the reference date as an argument.

/** `model` with a declared `propertyScale` of `property`. */
function withScale(base: CompanyModel, property: string, values: readonly string[]): CompanyModel {
  const scale: PropertyScale = {
    property,
    values,
    provenance: { file: "catalog/scales.c4v", range: range(0), selectionRange: range(0) },
  };
  return { ...base, propertyScales: { [property]: scale } };
}

describe("the table of well-known properties", () => {
  test("lists the fourteen keys once, in reading order, as lower_snake_case", () => {
    expect(WELL_KNOWN_PROPERTY_KEYS).toEqual([
      "lifecycle",
      "lifecycle_until",
      "criticality",
      "hosting",
      "business_owner",
      "it_owner",
      "vendor_support_until",
      "contract_end",
      "notice_period_months",
      "cost_per_year",
      "users",
      "disposition",
      "code",
      "review_status",
    ]);
    for (const key of WELL_KNOWN_PROPERTY_KEYS) expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  test("every key but the org code and the review status is well-known on systems; value keys list their values", () => {
    for (const property of WELL_KNOWN_PROPERTIES) {
      if (property.key !== "code" && property.key !== "review_status")
        expect(property.kinds, property.key).toContain("system");
      expect("values" in property, property.key).toBe(property.type === "value");
    }
    expect(wellKnownProperty("lifecycle")?.values).toEqual([
      "planned",
      "active",
      "phase_out",
      "end_of_life",
    ]);
    expect(wellKnownProperty("criticality")?.values).toEqual(["low", "medium", "high", "critical"]);
    expect(wellKnownProperty("hosting")?.values).toEqual([
      "on_premises",
      "private_cloud",
      "saas",
      "hybrid",
      "external_provider",
    ]);
    expect(wellKnownProperty("disposition")?.values).toEqual([
      "keep",
      "invest",
      "migrate",
      "retire",
    ]);
    expect(wellKnownProperty("review_status")?.values).toEqual([
      "draft",
      "in_review",
      "approved",
      "rework",
    ]);
    expect(wellKnownProperty("review_status")?.kinds).toEqual(["process"]);
    expect(wellKnownProperty("review_status", "system")).toBeUndefined();
  });

  test("a key is well-known only on its kinds, compared exactly", () => {
    expect(wellKnownProperty("hosting", "system")?.key).toBe("hosting");
    expect(wellKnownProperty("hosting", "capability")).toBeUndefined();
    expect(wellKnownProperty("criticality", "capability")?.type).toBe("value");
    expect(wellKnownProperty("criticality", "department")).toBeUndefined();
    expect(wellKnownProperty("Lifecycle")).toBeUndefined();
    expect(wellKnownProperty("toString")).toBeUndefined();
  });

  test("`code` is the org code of sites and legal entities, free text, a free key elsewhere", () => {
    // ADR-0009 update 2026-11-29: an org dimension table's key column holds it (ADR-0042 §5).
    expect(wellKnownProperty("code", "site")).toEqual({
      key: "code",
      type: "text",
      kinds: ["site", "legalEntity"],
    });
    expect(wellKnownProperty("code", "legalEntity")?.type).toBe("text");
    expect(wellKnownProperty("code", "system")).toBeUndefined();
    expect(wellKnownProperty("code", "department")).toBeUndefined();
    const code = wellKnownProperty("code");
    if (code === undefined) throw new Error("no property");
    expect(wellKnownValue(code, "1000")).toBe("1000");
  });
});

describe("values", () => {
  test("a value key accepts its values and resolves the German aliases of criticality", () => {
    const criticality = wellKnownProperty("criticality");
    const lifecycle = wellKnownProperty("lifecycle");
    if (criticality === undefined || lifecycle === undefined) throw new Error("no property");
    expect(wellKnownValue(criticality, "high")).toBe("high");
    expect(wellKnownValue(criticality, "hoch")).toBe("high");
    expect(wellKnownValue(criticality, "kritisch")).toBe("critical");
    expect(wellKnownValue(criticality, "Hoch")).toBeUndefined();
    expect(wellKnownValue(criticality, "toString")).toBeUndefined();
    expect(wellKnownValue(lifecycle, "end_of_life")).toBe("end_of_life");
    expect(wellKnownValue(lifecycle, "retired")).toBeUndefined();
  });

  test("dates are calendar dates as YYYY-MM-DD", () => {
    for (const date of ["2027-12-31", "2028-02-29", "2000-02-29", "0001-01-01"]) {
      expect(isIsoDate(date), date).toBe(true);
    }
    for (const text of ["2027-02-29", "1900-02-29", "2027-13-01", "2027-00-10", "2027-04-31"]) {
      expect(isIsoDate(text), text).toBe(false);
    }
    for (const text of ["31.12.2027", "2027-1-5", "2027-12-31T00:00", " 2027-12-31", ""]) {
      expect(isIsoDate(text), text).toBe(false);
    }
  });

  test("whole numbers and numbers have no sign, the decimal separator is a point", () => {
    const months = wellKnownProperty("notice_period_months");
    const cost = wellKnownProperty("cost_per_year");
    if (months === undefined || cost === undefined) throw new Error("no property");
    expect(wellKnownValue(months, "12")).toBe("12");
    for (const text of ["12.5", "-3", "zwölf", "", "1e3"]) {
      expect(wellKnownValue(months, text), text).toBeUndefined();
    }
    expect(wellKnownValue(cost, "48000")).toBe("48000");
    expect(wellKnownValue(cost, "1250.50")).toBe("1250.50");
    for (const text of ["48.000,00", "1250,50", "48000 EUR", ".5", "5."]) {
      expect(wellKnownValue(cost, text), text).toBeUndefined();
    }
  });

  test("monthsBefore keeps the day, or takes the month's last day", () => {
    expect(monthsBefore("2028-12-31", 12)).toBe("2027-12-31");
    expect(monthsBefore("2027-03-31", 1)).toBe("2027-02-28");
    expect(monthsBefore("2028-03-31", 1)).toBe("2028-02-29");
    expect(monthsBefore("2027-01-15", 3)).toBe("2026-10-15");
    expect(monthsBefore("2027-06-30", 0)).toBe("2027-06-30");
  });
});

describe("the fields of an element", () => {
  const erp = system("erp", {
    properties: {
      owner_note: "frei",
      cost_per_year: "48000",
      lifecycle: "active",
      criticality: "hoch",
      contract_end: "31.12.2028",
      hosting: "cloud",
    },
  });

  test("the well-known keys it sets, in table order, with what the text means", () => {
    expect(portfolioFields(model(erp), erp)).toEqual([
      { key: "lifecycle", type: "value", raw: "active", value: "active" },
      { key: "criticality", type: "value", raw: "hoch", value: "high" },
      { key: "hosting", type: "value", raw: "cloud" },
      { key: "contract_end", type: "date", raw: "31.12.2028" },
      { key: "cost_per_year", type: "number", raw: "48000", value: "48000" },
    ]);
  });

  test("a declared scale keeps the company's own words: no built-in meaning", () => {
    const scaled = withScale(model(erp), "criticality", ["niedrig", "mittel", "hoch"]);
    expect(portfolioFields(scaled, erp).find((field) => field.key === "criticality")).toEqual({
      key: "criticality",
      type: "value",
      raw: "hoch",
    });
    expect(portfolioValue(scaled, erp, "criticality")).toBe("hoch");
    expect(portfolioValueOrder(scaled, "criticality")).toEqual(["niedrig", "mittel", "hoch"]);
  });

  test("a key outside its kinds stays a free property", () => {
    const qualitaet = capability("qualitaet", {
      properties: { criticality: "high", hosting: "saas", cost_per_year: "10" },
    });
    expect(portfolioFields(model(qualitaet), qualitaet).map((field) => field.key)).toEqual([
      "criticality",
    ]);
    const einkauf = department("einkauf", { properties: { lifecycle: "active" } });
    expect(portfolioFields(model(einkauf), einkauf)).toEqual([]);
    const pps = module("erp.pps", { properties: { users: "40", contract_end: "2028-12-31" } });
    expect(portfolioFields(model(erp, pps), pps).map((field) => field.key)).toEqual(["users"]);
  });

  test("portfolioValue: the built-in value, else the text as written, else nothing", () => {
    const plain = model(erp);
    expect(portfolioValue(plain, erp, "criticality")).toBe("high");
    expect(portfolioValue(plain, erp, "hosting")).toBe("cloud");
    expect(portfolioValue(plain, erp, "disposition")).toBeUndefined();
    expect(portfolioValueOrder(plain, "criticality")).toEqual([
      "low",
      "medium",
      "high",
      "critical",
    ]);
    expect(portfolioValueOrder(plain, "contract_end")).toEqual([]);
  });
});

describe("the currency", () => {
  test("EUR unless c4visual.json names a three-letter code", () => {
    expect(DEFAULT_CURRENCY).toBe("EUR");
    expect(currencyOf(model())).toBe("EUR");
    expect(currencyOf({ ...model(), currency: "CHF" })).toBe("CHF");
    expect(currencyCode("chf")).toBe("CHF");
    expect(currencyCode("USD")).toBe("USD");
    for (const value of ["Euro", "€", "", "EU", 978, null, undefined]) {
      expect(currencyCode(value), String(value)).toBeUndefined();
    }
  });
});

describe("date-relative findings (C4V-VAL-008, C4V-VAL-009)", () => {
  const o2c = process("o2c", {
    department: "vertrieb",
    steps: [{ id: "auftrag", system: "erp.vertrieb" }],
  });

  function workspace(properties: Readonly<Record<string, string>>): CompanyModel {
    return model(
      system("erp", { properties, line: 3 }),
      module("erp.vertrieb"),
      system("archiv", { properties, line: 9 }),
      o2c,
    );
  }

  test("vendor support that ended before the date, on a system processes still use", () => {
    const ended = workspace({ vendor_support_until: "2026-06-30" });
    expect(portfolioDateFindings(ended, "2026-11-14")).toStrictEqual([
      {
        code: "C4V-VAL-008",
        severity: "info",
        params: { system: "element:erp", date: "2026-06-30" },
        target: "element:erp",
        source: { file: "catalog/systems.c4v", range: range(3) },
      },
    ]);
    // The last day of support is still supported.
    expect(portfolioDateFindings(ended, "2026-06-30")).toEqual([]);
    expect(portfolioDateFindings(ended, "2026-07-01")).toHaveLength(1);
  });

  test("vendor support: an archived process is no use, another one that runs is (#784)", () => {
    const ended = { properties: { vendor_support_until: "2026-06-30" } };
    const archived = process("alt", {
      department: "vertrieb",
      properties: { lifecycle: "end_of_life" },
      steps: [{ id: "fax", system: "erp" }],
    });
    expect(portfolioDateFindings(model(system("erp", ended), archived), "2026-11-14")).toEqual([]);
    expect(
      portfolioDateFindings(
        model(system("erp", ended), module("erp.vertrieb"), archived, o2c),
        "2026-11-14",
      ),
    ).toHaveLength(1);
  });

  test("a contract from 90 days before the last day to give notice until it has ended", () => {
    const contract = model(
      system("crm", { properties: { contract_end: "2027-03-31", notice_period_months: "6" } }),
      asset("presse", { properties: { contract_end: "2027-03-31", notice_period_months: "1" } }),
    );
    const codes = (today: string) =>
      portfolioDateFindings(contract, today).map((finding) => `${finding.code} ${finding.target}`);
    // Notice by 2026-09-30 and by 2027-02-28: the reminder of the first came on that very day (#784).
    expect(codes("2026-07-01")).toEqual([]);
    expect(codes("2026-07-02")).toEqual(["C4V-VAL-009 element:crm"]);
    expect(codes("2026-11-29")).toEqual(["C4V-VAL-009 element:crm"]);
    expect(codes("2026-11-30").sort()).toEqual([
      "C4V-VAL-009 element:crm",
      "C4V-VAL-009 element:presse",
    ]);
    expect(codes("2027-03-31")).toHaveLength(2);
    expect(codes("2027-04-01")).toEqual([]);
    const params = (today: string) => portfolioDateFindings(contract, today)[0]?.params;
    const crm = { element: "element:crm", date: "2027-03-31", months: 6, lastDay: "2026-09-30" };
    expect(params("2026-07-02")).toEqual({ ...crm, notice: "open" });
    // On the last day itself notice can still be given.
    expect(params("2026-09-30")).toEqual({ ...crm, notice: "open" });
    expect(params("2026-10-01")).toEqual({ ...crm, notice: "missed" });
  });

  test.each([
    // Over February with and without a leap day, over a year's end, and with a notice period.
    ["2028-04-30", "0", "2028-01-30", "2028-01-31"],
    ["2027-04-30", "0", "2027-01-29", "2027-01-30"],
    ["2027-01-15", "0", "2026-10-16", "2026-10-17"],
    ["2027-03-31", "1", "2026-11-29", "2026-11-30"],
  ])(
    "a contract until %s, %s months of notice: nothing on %s, told on %s",
    (end, months, before, first) => {
      const properties = { contract_end: end, notice_period_months: months };
      const contract = model(system("crm", { properties }));
      expect(portfolioDateFindings(contract, before)).toEqual([]);
      expect(portfolioDateFindings(contract, first)).toHaveLength(1);
    },
  );

  test.each([
    // A contract that ends with its month: notice by the end of a month. Any other: the same day.
    ["2029-06-30", "3", "2029-03-31"],
    ["2027-02-28", "3", "2026-11-30"],
    ["2028-02-28", "3", "2027-11-28"],
    ["2028-05-31", "3", "2028-02-29"],
    ["2027-12-31", "3", "2027-09-30"],
    ["2027-06-15", "3", "2027-03-15"],
    ["2027-06-30", "0", "2027-06-30"],
  ])("the last day to give notice for %s and %s months is %s", (end, months, lastDay) => {
    const properties = { contract_end: end, notice_period_months: months };
    const contract = model(system("crm", { properties }));
    expect(portfolioDateFindings(contract, lastDay)[0]?.params).toMatchObject({
      lastDay,
      notice: "open",
    });
  });

  test("off without the keys, for malformed values and under a declared scale", () => {
    expect(portfolioDateFindings(workspace({}), "2030-01-01")).toEqual([]);
    expect(portfolioDateFindings(workspace({ contract_end: "2030-01-31" }), "2030-01-01")).toEqual(
      [],
    );
    const malformed = workspace({
      vendor_support_until: "30.06.2026",
      contract_end: "2030-01-31",
      notice_period_months: "drei",
    });
    expect(portfolioDateFindings(malformed, "2030-01-01")).toEqual([]);
    const scaled = withScale(
      workspace({ vendor_support_until: "2026-06-30" }),
      "vendor_support_until",
      ["2026-06-30"],
    );
    expect(portfolioDateFindings(scaled, "2030-01-01")).toEqual([]);
  });

  test("the same model and date give the same findings; the date must be an ISO date", () => {
    const ended = workspace({
      vendor_support_until: "2026-06-30",
      contract_end: "2027-01-31",
      notice_period_months: "3",
    });
    const first = portfolioDateFindings(ended, "2026-11-14");
    expect(portfolioDateFindings(ended, "2026-11-14")).toStrictEqual(first);
    expect(first.map((finding) => `${finding.code} ${finding.target}`)).toEqual([
      "C4V-VAL-008 element:erp",
      "C4V-VAL-009 element:erp",
      "C4V-VAL-009 element:archiv",
    ]);
    expect(() => portfolioDateFindings(ended, "14.11.2026")).toThrow(RangeError);
    expect(() => portfolioDateFindings(ended, "")).toThrow(RangeError);
  });
});

test("who answers for a process: a text that says something, else nobody", () => {
  expect(processOwner({ properties: { business_owner: " Leitung Einkauf " } })).toBe(
    "Leitung Einkauf",
  );
  expect(processOwner({ properties: { business_owner: "  " } })).toBeUndefined();
  expect(processOwner({ properties: {} })).toBeUndefined();
  expect(wellKnownProperty("business_owner", "process")?.type).toBe("text");
});
