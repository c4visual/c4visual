import { type CompanyModel, diff, type PropertyScale, summarizeDiff } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  capability,
  department,
  group,
  iface,
  masterData,
  model,
  module,
  process,
  range,
  role,
  type StepSpec,
  system,
} from "./builders";

function summaries(before: CompanyModel, after: CompanyModel) {
  return summarizeDiff(diff(before, after), before, after);
}

const STEPS: readonly StepSpec[] = [
  { id: "s1", name: "Auftrag erfassen", system: "erp" },
  { id: "s2", name: "Auftrag prüfen" },
  { id: "s3", name: "Lieferung anlegen" },
];

function o2c(steps: readonly StepSpec[] = STEPS, name = "Order-to-Cash") {
  return process("o2c", { department: "vertrieb", name, steps });
}

describe("elements", () => {
  test("added, removed, then changed, each by key, with the name of its side", () => {
    const before = model(
      system("erp", { name: "ERP" }),
      system("fax", { name: "Faxserver" }),
      department("vertrieb", { name: "Vertrieb" }),
      role("vertrieb.innendienst", { name: "Innendienst" }),
    );
    const after = model(
      system("erp", { name: "SAP ERP" }),
      system("crm", { name: "CRM" }),
      iface("crm_erp", "crm", "erp", { name: "CRM → ERP" }),
      department("vertrieb", { name: "Vertrieb" }),
      role("vertrieb.innendienst", { name: "Innendienst", description: "Nimmt Aufträge an" }),
    );
    expect(summaries(before, after)).toEqual([
      { change: "added", key: "element:crm", kind: "system", name: "CRM" },
      { change: "added", key: "interface:crm_erp", kind: "interface", name: "CRM → ERP" },
      { change: "removed", key: "element:fax", kind: "system", name: "Faxserver" },
      { change: "changed", key: "element:erp", kind: "system", name: "SAP ERP" },
      { change: "changed", key: "role:vertrieb.innendienst", kind: "role", name: "Innendienst" },
    ]);
  });

  test("no change, no line", () => {
    const same = model(system("erp"), o2c());
    expect(summaries(same, same)).toEqual([]);
  });

  test("a part added or removed with its parent has no line of its own", () => {
    const erp = [system("erp", { name: "ERP" }), module("erp.pps", { name: "PPS" })];
    const material = [masterData("material", { name: "Material" }), group("material.dispo")];
    const tree = [
      capability("vertrieb", { name: "Vertrieb" }),
      capability("angebot", { name: "Angebot", parent: "vertrieb" }),
    ];
    const empty = model();
    const full = model(erp, material, tree);
    expect(summaries(empty, full)).toEqual([
      { change: "added", key: "capability:vertrieb", kind: "capability", name: "Vertrieb" },
      { change: "added", key: "data:material", kind: "masterData", name: "Material" },
      { change: "added", key: "element:erp", kind: "system", name: "ERP" },
    ]);
    expect(summaries(full, empty)).toMatchObject([
      { change: "removed", key: "capability:vertrieb" },
      { change: "removed", key: "data:material" },
      { change: "removed", key: "element:erp" },
    ]);
  });

  test("a part added to a parent that stays has its line", () => {
    const before = model(system("erp", { name: "ERP" }));
    const after = model(system("erp", { name: "ERP" }), module("erp.pps", { name: "PPS" }));
    expect(summaries(before, after)).toEqual([
      { change: "added", key: "element:erp.pps", kind: "module", name: "PPS" },
    ]);
  });

  test("a renamed element is one changed line under its new key", () => {
    const before = model(system("erp", { name: "ERP" }));
    const after = model(system("sap", { name: "ERP" }));
    const changes = diff(before, after, { renamedKeys: { "element:erp": "element:sap" } });
    expect(summarizeDiff(changes, before, after)).toEqual([
      { change: "changed", key: "element:sap", kind: "system", name: "ERP" },
    ]);
  });
});

describe("the steps of a changed process", () => {
  const about = { key: "process:o2c", kind: "process", name: "Order-to-Cash" };

  test("added, removed, renamed, in that order, each by step id", () => {
    const after = o2c([
      { id: "s0", name: "Bonität prüfen" },
      { id: "s1", name: "Auftrag anlegen", system: "erp" },
      { id: "s3", name: "Lieferung anlegen" },
      { id: "s4" },
    ]);
    expect(summaries(model(o2c()), model(after))).toEqual([
      { change: "stepAdded", ...about, step: "Bonität prüfen" },
      // A step without a name reads as its id.
      { change: "stepAdded", ...about, step: "s4" },
      { change: "stepRemoved", ...about, step: "Auftrag prüfen" },
      { change: "stepRenamed", ...about, step: "Auftrag anlegen", from: "Auftrag erfassen" },
    ]);
  });

  test("whatever else changed is one changed line after the steps", () => {
    const after = process("o2c", {
      department: "vertrieb",
      name: "Order-to-Cash",
      description: "Vom Auftrag bis zum Zahlungseingang",
      steps: [
        { id: "s1", name: "Auftrag erfassen", system: "crm" },
        { id: "s2", name: "Auftrag prüfen", manual: true },
        { id: "s3", name: "Lieferung anlegen" },
        { id: "s4", name: "Rechnung stellen" },
      ],
    });
    expect(summaries(model(o2c()), model(after))).toEqual([
      { change: "stepAdded", ...about, step: "Rechnung stellen" },
      { change: "changed", ...about },
    ]);
  });

  test("a step that gains or loses its name, links or another order: a changed line", () => {
    const [s1, s2, s3] = STEPS as [StepSpec, StepSpec, StepSpec];
    for (const steps of [
      [s1, { id: "s2" }, s3],
      [s1, { ...s2, system: "erp" }, s3],
      [s2, s1, s3],
    ]) {
      expect(summaries(model(o2c()), model(o2c(steps)))).toEqual([{ change: "changed", ...about }]);
    }
  });

  test("a renamed process with the same steps is one changed line under its new name", () => {
    expect(summaries(model(o2c()), model(o2c(STEPS, "Auftragsabwicklung")))).toEqual([
      { change: "changed", ...about, name: "Auftragsabwicklung" },
    ]);
  });

  test("an added process has one line, not one per step", () => {
    expect(summaries(model(), model(o2c()))).toEqual([{ change: "added", ...about }]);
  });
});

describe("value scales", () => {
  function scale(property: string, values: readonly string[], file = "catalog/scales.c4v") {
    const provenance = { file, range: range(0, 0, 40), selectionRange: range(0, 14, 25) };
    return { property, values, provenance } satisfies PropertyScale;
  }

  function scaled(base: CompanyModel, ...scales: readonly PropertyScale[]): CompanyModel {
    return {
      ...base,
      propertyScales: Object.fromEntries(scales.map((item) => [item.property, item])),
    };
  }

  test("a diff with only scale changes has a line per scale, by property", () => {
    const elements = model(system("erp", { name: "ERP" }));
    const before = scaled(
      elements,
      scale("lifecycle", ["plan", "active", "retire"]),
      scale("criticality", ["niedrig", "hoch"]),
      scale("reife", ["1", "2"]),
    );
    const after = scaled(
      elements,
      scale("reife", ["1", "2"]),
      scale("criticality", ["niedrig", "mittel", "hoch"]),
      scale("aufwand", ["S", "M", "L"]),
    );
    expect(summaries(before, after)).toEqual([
      { change: "scaleAdded", property: "aufwand" },
      { change: "scaleChanged", property: "criticality" },
      { change: "scaleRemoved", property: "lifecycle" },
    ]);
    // The first scale of a model, and the last one gone.
    expect(summaries(elements, after).map(({ change }) => change)).toEqual([
      "scaleAdded",
      "scaleAdded",
      "scaleAdded",
    ]);
    expect(summaries(scaled(elements, scale("reife", ["1", "2"])), elements)).toEqual([
      { change: "scaleRemoved", property: "reife" },
    ]);
  });

  test("the scales come after the elements, as the review lists them", () => {
    const before = scaled(
      model(system("erp", { name: "ERP" }), system("fax", { name: "Faxserver" })),
      scale("criticality", ["niedrig", "hoch"]),
    );
    const after = scaled(
      model(system("erp", { name: "SAP ERP" }), system("crm", { name: "CRM" })),
      scale("criticality", ["hoch", "niedrig"]),
    );
    expect(summaries(before, after)).toEqual([
      { change: "added", key: "element:crm", kind: "system", name: "CRM" },
      { change: "removed", key: "element:fax", kind: "system", name: "Faxserver" },
      { change: "changed", key: "element:erp", kind: "system", name: "SAP ERP" },
      { change: "scaleChanged", property: "criticality" },
    ]);
  });

  test("a scale that only moved to another file is no line", () => {
    const elements = model(system("erp"));
    const values = ["niedrig", "hoch"];
    const moved = scale("criticality", values, "catalog/other.c4v");
    expect(
      summaries(scaled(elements, scale("criticality", values)), scaled(elements, moved)),
    ).toEqual([]);
  });
});
