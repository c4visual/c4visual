import { describe, expect, test } from "vitest";
import { kpi011 } from "../../../src/rules/kpi/kpi-011";
import {
  field,
  group,
  iface,
  masterData,
  model,
  module,
  range,
  system,
  transactionData,
} from "../../builders";

/** The Kundenstamm: its key field in the CRM's group, the ERP's group without it. */
const kunde = [
  masterData("kunde"),
  group("kunde.kontakt", { leading: "crm" }),
  group("kunde.kaufmaennisch", { leading: "erp" }),
  field("kunde.nummer", { group: "kontakt", key: true }),
  field("kunde.zahlungsziel", { group: "kaufmaennisch" }),
];

describe("C4V-KPI-011: the origin has no key of a referenced object", () => {
  test("an origin without the key group is a warning at the referencing field", () => {
    const found = kpi011.check(
      model(
        system("crm"),
        system("erp"),
        ...kunde,
        transactionData("rechnung", { origin: "erp" }),
        field("rechnung.kunde", { references: "kunde", line: 9 }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-011",
        severity: "warning",
        params: {
          field: "field:rechnung.kunde",
          data: "data:rechnung",
          group: "data:kunde.kontakt",
          system: "element:erp",
        },
        target: "field:rechnung.kunde",
        source: { file: "catalog/masterdata.c4v", range: range(9) },
      },
    ]);
  });

  test("leading, consuming or receiving the key group is no finding, at system level", () => {
    const fact = (origin: string) => [
      transactionData("rechnung", { origin }),
      field("rechnung.kunde", { references: "kunde" }),
    ];
    const systems = [system("crm"), system("erp"), module("erp.fibu"), module("crm.app")];
    const withGroup = (options: Parameters<typeof group>[1]) => [
      masterData("kunde"),
      group("kunde.kontakt", options),
      field("kunde.nummer", { group: "kontakt", key: true }),
    ];
    // Leads: the origin is a module of the leading system.
    expect(
      kpi011.check(model(...systems, ...withGroup({ leading: "crm" }), ...fact("crm.app"))),
    ).toEqual([]);
    // Consumes: a declared consumer (its missing interface is C4V-MD-003's finding).
    expect(
      kpi011.check(
        model(
          ...systems,
          ...withGroup({ leading: "crm", consumers: ["erp.fibu"] }),
          ...fact("erp"),
        ),
      ),
    ).toEqual([]);
    // Receives: an interface carrying the group, or the whole object, to the origin.
    for (const carries of ["kunde.kontakt", "kunde"]) {
      expect(
        kpi011.check(
          model(
            ...systems,
            ...withGroup({ leading: "crm" }),
            ...fact("erp"),
            iface("crm_erp", "crm", "erp", { carries: [carries] }),
          ),
        ),
      ).toEqual([]);
    }
  });

  test("a line without origin is checked against its header's", () => {
    const found = kpi011.check(
      model(
        system("crm"),
        system("erp"),
        ...kunde,
        transactionData("rechnung", { origin: "erp" }),
        field("rechnung.nummer", { key: true }),
        transactionData("position", { partOf: "rechnung" }),
        field("position.kunde", { references: "kunde" }),
      ),
    );
    expect(found.map((d) => [d.target, d.params.system])).toEqual([
      ["field:position.kunde", "element:erp"],
    ]);
  });

  test("an implicit group is the object itself; a compound key in two groups is checked per group", () => {
    const found = kpi011.check(
      model(
        system("crm"),
        system("erp"),
        masterData("lieferant", { leading: "crm" }),
        field("lieferant.nummer", { key: true }),
        masterData("material"),
        group("material.a", { leading: "crm" }),
        group("material.b", { leading: "erp" }),
        field("material.nummer", { group: "a", key: true }),
        field("material.werk", { group: "b", key: true }),
        transactionData("bestellung", { origin: "erp" }),
        field("bestellung.lieferant", { references: "lieferant" }),
        field("bestellung.material", { references: "material" }),
      ),
    );
    expect(found.map((d) => [d.target, d.params.group])).toEqual([
      ["field:bestellung.lieferant", "data:lieferant"],
      ["field:bestellung.material", "data:material.a"],
    ]);
  });

  test("no origin, no key field, a key beside groups, a related fact or a dangling one: no finding", () => {
    const found = kpi011.check(
      model(
        system("crm"),
        system("erp"),
        ...kunde,
        masterData("ohne_schluessel", { leading: "crm" }),
        field("ohne_schluessel.name"),
        masterData("artikel"),
        group("artikel.c", { leading: "crm" }),
        field("artikel.nummer", { key: true }),
        transactionData("auftrag", { origin: "crm" }),
        transactionData("rechnung", { origin: "erp" }),
        field("rechnung.ohne", { references: "ohne_schluessel" }),
        field("rechnung.artikel", { references: "artikel" }),
        field("rechnung.auftrag", { references: "auftrag" }),
        field("rechnung.fehlt", { references: "fehlt" }),
        transactionData("notiz"),
        field("notiz.kunde", { references: "kunde" }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("findings are sorted by source", () => {
    const found = kpi011.check(
      model(
        system("crm"),
        system("erp"),
        ...kunde,
        transactionData("rechnung", { origin: "erp" }),
        field("rechnung.b", { references: "kunde", line: 2 }),
        field("rechnung.a", { references: "kunde", line: 3 }),
        field("rechnung.c", { references: "kunde", line: 1 }),
      ),
    );
    expect(found.map((d) => d.target)).toEqual([
      "field:rechnung.c",
      "field:rechnung.b",
      "field:rechnung.a",
    ]);
  });

  test("an origin that does not resolve (C4V-REF-001) is no origin: no finding", () => {
    const found = kpi011.check(
      model(
        system("crm"),
        system("erp"),
        ...kunde,
        transactionData("rechnung", { origin: "erpp" }),
        field("rechnung.kunde", { references: "kunde" }),
        transactionData("rechnungsposition", { partOf: "rechnung" }),
        field("rechnungsposition.kunde", { references: "kunde" }),
      ),
    );
    expect(found).toEqual([]);
  });
});
