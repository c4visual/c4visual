import { describe, expect, test, vi } from "vitest";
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
  test("a chain into a partOf cycle: the same answers in any order of the questions", () => {
    // t0 → t1 → … → t9 → t5: the cycle t5 … t9; c writes t0, b writes t2, a writes t7.
    const chain = () =>
      model(
        ...Array.from({ length: 10 }, (_, at) =>
          transactionData(`t${at}`, { partOf: `t${at === 9 ? 5 : at + 1}` }),
        ),
        process("a", { department: "a", steps: [{ id: "s", name: "S", writes: ["t7"] }] }),
        process("b", { department: "b", steps: [{ id: "s", name: "S", writes: ["t2"] }] }),
        process("c", { department: "c", steps: [{ id: "s", name: "S", writes: ["t0"] }] }),
      );
    const expected = [
      ["a", "b", "c"],
      ["a", "b"],
      ["a", "b"],
      ["a"],
      ["a"],
      ["a"],
      ["a"],
      ["a"],
      ["a"],
      ["a"],
    ];
    const forwards = chain();
    const backwards = chain();
    const cycleFirst = chain();
    const ask = (on: typeof m, at: number) => fieldHolderDepartments(on, `data:t${at}`);
    expect(expected.map((_, at) => ask(forwards, at))).toEqual(expected);
    expect(expected.map((_, at) => ask(backwards, 9 - at)).reverse()).toEqual(expected);
    expect(ask(cycleFirst, 7)).toEqual(["a"]);
    expect(expected.map((_, at) => ask(cycleFirst, at))).toEqual(expected);
  });
  test("a long chain is resolved once per model, not once per question", () => {
    const length = 20_000;
    const pad = (at: number) => String(at).padStart(5, "0");
    const long = model(
      ...Array.from({ length }, (_, at) =>
        transactionData(`t${pad(at)}`, at + 1 < length ? { partOf: `t${pad(at + 1)}` } : {}),
      ),
      process("p", {
        department: "vertrieb",
        steps: [{ id: "s", name: "S", writes: [`t${pad(length - 1)}`] }],
      }),
    );
    for (let at = 0; at < length; at++) {
      expect(fieldHolderDepartments(long, `data:t${pad(at)}`)).toEqual(["vertrieb"]);
    }
  });
  test("inherited writers are sorted once per distinct set, not once per record", () => {
    // 35 departments write the root of a 48-record chain; no record below adds a writer.
    const departments = Array.from({ length: 35 }, (_, at) => `d${String(at).padStart(2, "0")}`);
    const id = (at: number) => `r${String(at).padStart(2, "0")}`;
    const chain = model(
      ...Array.from({ length: 48 }, (_, at) =>
        transactionData(id(at), at === 0 ? {} : { partOf: id(at - 1) }),
      ),
      ...departments.map((department) =>
        process(`p_${department}`, {
          department,
          steps: [{ id: "s", name: "S", writes: [id(0)] }],
        }),
      ),
    );
    const sorts = vi.spyOn(Array.prototype, "sort");
    let answers: string[][];
    let sorted: number;
    try {
      answers = Array.from({ length: 48 }, (_, at) =>
        fieldHolderDepartments(chain, `data:${id(at)}`),
      );
      sorted = sorts.mock.calls.length;
    } finally {
      sorts.mockRestore();
    }
    expect(answers.every((answer) => answer.join() === departments.join())).toBe(true);
    // The root's own writers, sorted once; every record below shares that list.
    expect(sorted).toBe(1);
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
