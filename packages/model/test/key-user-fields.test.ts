import { describe, expect, test } from "vitest";
import {
  fieldHolderDepartments,
  fieldOperationDepartments,
  type InterviewOperation,
  keyUserFieldOperation,
} from "../src/index";
import { field, group, masterData, model, process, transactionData } from "./builders";

const m = model(
  masterData("kunde", { maintainedBy: ["vertrieb"] }),
  field("kunde.name"),
  masterData("material"),
  group("material.dispo", { maintainedBy: ["einkauf", "vertrieb"] }),
  field("material.nummer", { group: "dispo" }),
  masterData("lager", { maintainedBy: ["logistik"] }),
  group("lager.bestand"),
  transactionData("rechnung"),
  transactionData("rechnung.position", { partOf: "rechnung" }),
  masterData("vertrieb.notiz", { local: true }),
  process("fakturieren", {
    department: "vertrieb",
    steps: [{ id: "s1", name: "Buchen", writes: ["rechnung"] }],
  }),
);

describe("fieldHolderDepartments", () => {
  test("an object without groups is its maintainers' data", () => {
    expect(fieldHolderDepartments(m, "data:kunde")).toEqual(["vertrieb"]);
  });
  test("a group is its maintainers' data, sorted", () => {
    expect(fieldHolderDepartments(m, "data:material.dispo")).toEqual(["einkauf", "vertrieb"]);
  });
  test("an object with groups has no data at object level", () => {
    expect(fieldHolderDepartments(m, "data:lager")).toEqual([]);
    expect(fieldHolderDepartments(m, "data:material")).toEqual([]);
  });
  test("transaction data is its writers' data, also through partOf", () => {
    expect(fieldHolderDepartments(m, "data:rechnung")).toEqual(["vertrieb"]);
    expect(fieldHolderDepartments(m, "data:rechnung.position")).toEqual(["vertrieb"]);
  });
  test("local data and unknown keys are nobody's", () => {
    expect(fieldHolderDepartments(m, "data:vertrieb.notiz")).toEqual([]);
    expect(fieldHolderDepartments(m, "data:gibtsnicht")).toEqual([]);
  });
});

describe("keyUserFieldOperation", () => {
  const op = (operation: unknown) => operation as InterviewOperation;
  test("accepts the key-user attributes only", () => {
    const add = { op: "addField", data: "data:kunde", name: "Branche", aliases: ["Sektor"] };
    expect(keyUserFieldOperation(op(add))).toEqual(add);
    expect(
      keyUserFieldOperation(op({ op: "addField", data: "data:kunde", name: "X", type: "text" })),
    ).toBeUndefined();
    const set = { op: "setElementField", element: "field:kunde.name", description: "Text" };
    expect(keyUserFieldOperation(op(set))).toEqual(set);
    expect(keyUserFieldOperation(op({ ...set, name: "Anders" }))).toBeUndefined();
  });
  test("a setElementField on a non-field key is no key-user operation", () => {
    expect(
      keyUserFieldOperation(
        op({ op: "setElementField", element: "data:kunde", description: "Text" }),
      ),
    ).toBeUndefined();
  });
});

describe("fieldOperationDepartments", () => {
  test("an addField is the data's departments", () => {
    expect(
      fieldOperationDepartments(m, { op: "addField", data: "data:material.dispo", name: "X" }),
    ).toEqual(["einkauf", "vertrieb"]);
  });
  test("a setElementField is its group's, else its object's departments", () => {
    expect(
      fieldOperationDepartments(m, {
        op: "setElementField",
        element: "field:material.nummer",
        description: "x",
      }),
    ).toEqual(["einkauf", "vertrieb"]);
    expect(
      fieldOperationDepartments(m, {
        op: "setElementField",
        element: "field:kunde.name",
        description: "x",
      }),
    ).toEqual(["vertrieb"]);
  });
  test("a field `model` lacks takes its holder from `declaredOn`, its departments from `model`", () => {
    const added = model(
      masterData("kunde", { maintainedBy: ["einkauf"] }),
      field("kunde.name"),
      masterData("material"),
      group("material.dispo", { maintainedBy: ["einkauf", "vertrieb"] }),
      field("material.neu", { group: "dispo" }),
      group("material.neu", { maintainedBy: ["vertrieb"] }),
      field("material.anders", { group: "neu" }),
    );
    const ofField = (element: `field:${string}`) =>
      fieldOperationDepartments(m, { op: "setElementField", element, description: "x" }, added);
    expect(ofField("field:material.neu")).toEqual(["einkauf", "vertrieb"]);
    // A field `model` declares keeps its holder there; a holder `model` lacks is nobody's.
    expect(ofField("field:kunde.name")).toEqual(["vertrieb"]);
    expect(ofField("field:material.anders")).toEqual([]);
  });
  test("an unknown field is nobody's", () => {
    expect(
      fieldOperationDepartments(m, {
        op: "setElementField",
        element: "field:kunde.fehlt",
        description: "x",
      }),
    ).toEqual([]);
  });
});
