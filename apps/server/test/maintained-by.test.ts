import { type AppliedOperations, compile } from "@c4visual/engine";
import type { CompanyModel, DataKey, EditOperation, FieldKey } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { proposalScope } from "../src/proposals/paths.ts";
import {
  combineMaintainedBy,
  type FieldOperation,
  fieldDepartments,
  fieldOperation,
  fieldOperationLists,
  maintainedByOfPlan,
  maintainedDepartments,
  replayMaintainedBy,
} from "../src/write/maintained-by.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The server's side of the ADR-0026 and ADR-0041 exceptions (write/maintained-by.ts): which
// catalog files a plan changes through `setMaintainedBy` and key-user field operations alone,
// whose data a field's target is, and how a proposal's own change and a new one combine. The
// replay itself runs on real git in maintained-by-scope.test.ts and maintained-by-fields.test.ts.

const MASTERDATA = "catalog/masterdata.c4v";
const SYSTEMS = "catalog/systems.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

const maintains = (department: string): EditOperation => ({
  op: "setMaintainedBy",
  group: "data:kunde.kontakt",
  department: `org:${department}`,
  maintains: true,
});
const describeErp: EditOperation = {
  op: "setDescription",
  element: "element:erp",
  description: "x",
};

/** A plan's edits as `applyOperations` returns them: one entry per operation. */
function applied(
  touched: readonly (readonly string[])[],
  creates: readonly string[] = [],
): Pick<AppliedOperations, "edits" | "files"> {
  const edits = touched.map((files, index) => ({
    files: files.map((file) => ({ file, edits: [] })),
    creates: index === 0 ? creates.map((file) => ({ file, text: "" })) : [],
    deletes: [],
    renamedKeys: {},
  }));
  const files = new Map([...touched.flat(), ...creates].map((path) => [path, "changed"]));
  return { edits, files };
}

describe("maintainedByOfPlan", () => {
  test("a catalog file edited by setMaintainedBy alone, with the departments it names", () => {
    const operations = [maintains("vertrieb"), maintains("einkauf"), describeErp];
    expect(
      maintainedByOfPlan(operations, applied([[MASTERDATA], [MASTERDATA], [SYSTEMS]])),
    ).toEqual([{ path: MASTERDATA, departments: ["einkauf", "vertrieb"] }]);
  });

  test("another operation in the file, an extra change or a department file gives none", () => {
    const operations = [maintains("vertrieb"), describeErp];
    expect(maintainedByOfPlan(operations, applied([[MASTERDATA], [MASTERDATA]]))).toEqual([]);
    expect(
      maintainedByOfPlan([maintains("vertrieb")], applied([[MASTERDATA]]), [MASTERDATA]),
    ).toEqual([]);
    expect(maintainedByOfPlan([maintains("vertrieb")], applied([[VERTRIEB]]))).toEqual([]);
    // A file an operation creates is no maintenance of an existing statement.
    expect(
      maintainedByOfPlan(
        [describeErp, maintains("vertrieb")],
        applied([[], [MASTERDATA]], [MASTERDATA]),
      ),
    ).toEqual([]);
  });

  test("maintainedDepartments lists the department ids of the batch", () => {
    expect(
      maintainedDepartments([maintains("vertrieb"), describeErp, maintains("einkauf")]),
    ).toEqual(["einkauf", "vertrieb"]);
  });
});

describe("combineMaintainedBy", () => {
  const vertrieb = { path: MASTERDATA, departments: ["vertrieb"] };

  test("a path one side changes keeps the exception that side has", () => {
    expect(
      combineMaintainedBy(
        { paths: [MASTERDATA], changes: [vertrieb] },
        { paths: [VERTRIEB], changes: [] },
      ),
    ).toEqual([vertrieb]);
    expect(
      combineMaintainedBy(
        { paths: [VERTRIEB], changes: [] },
        { paths: [MASTERDATA], changes: [vertrieb] },
      ),
    ).toEqual([vertrieb]);
  });

  test("a path both change keeps it only when both have it, with both sides' departments", () => {
    const einkauf = { path: MASTERDATA, departments: ["einkauf"] };
    expect(
      combineMaintainedBy(
        { paths: [MASTERDATA], changes: [vertrieb] },
        { paths: [MASTERDATA], changes: [einkauf] },
      ),
    ).toEqual([{ path: MASTERDATA, departments: ["einkauf", "vertrieb"] }]);
    expect(
      combineMaintainedBy(
        { paths: [MASTERDATA], changes: [vertrieb] },
        { paths: [MASTERDATA], changes: [] },
      ),
    ).toEqual([]);
    expect(
      combineMaintainedBy(
        { paths: [MASTERDATA], changes: [] },
        { paths: [MASTERDATA], changes: [vertrieb] },
      ),
    ).toEqual([]);
  });

  test("field lists of both sides are kept, each once", () => {
    const own = { path: MASTERDATA, departments: [], fields: [["vertrieb"]] };
    const added = {
      path: MASTERDATA,
      departments: ["vertrieb"],
      fields: [["einkauf", "vertrieb"]],
    };
    expect(
      combineMaintainedBy(
        { paths: [MASTERDATA], changes: [own] },
        { paths: [MASTERDATA], changes: [added] },
      ),
    ).toEqual([
      {
        path: MASTERDATA,
        departments: ["vertrieb"],
        fields: [["einkauf", "vertrieb"], ["vertrieb"]],
      },
    ]);
  });
});

// ADR-0041: whose data a field's target is, on a compiled model (one compile per file).

const FIELDS_MASTERDATA = `masterData kunde "Kundenstamm" {
  group kontakt "Kontaktdaten" {
    leading erp
    maintainedBy vertrieb, einkauf
    field telefon "Telefon"
  }
  group buchhaltung "Buchhaltung" {
    leading erp
    maintainedBy einkauf
  }
}
masterData lieferant "Lieferantenstamm" {
  leading erp
  maintainedBy einkauf
  field nummer "Lieferantennummer" { key }
}
transactionData auftrag "Kundenauftrag" {
  origin erp
}
transactionData position "Auftragsposition" {
  partOf auftrag
  field menge "Menge"
}
transactionData lieferung "Lieferung" {
  origin erp
}
`;

const FIELDS_VERTRIEB = `department vertrieb "Vertrieb" {
  uses erp
  process o2c "Order-to-Cash" {
    step anlegen "Auftrag anlegen" {
      system erp
      writes auftrag
      reads lieferung
    }
  }
  local masterData notizen "Notizen" {
    leading erp
    maintainedBy vertrieb
  }
}
`;

const FIELDS_WORKSPACE = new Map([
  ["c4visual.json", WORKSPACE_CONFIG],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [SYSTEMS, 'system erp "ERP" {\n  category erp\n}\n'],
  [MASTERDATA, FIELDS_MASTERDATA],
  [VERTRIEB, FIELDS_VERTRIEB],
  ["departments/einkauf/einkauf.c4v", 'department einkauf "Einkauf" {\n  uses erp\n}\n'],
]);

const addTo = (data: string): EditOperation => ({
  op: "addField",
  data: data as DataKey,
  name: "Neu",
});

const describeField = (element: string): EditOperation => ({
  op: "setElementField",
  element: element as FieldKey,
  description: "x",
});

describe("fieldOperation (ADR-0041 attributes)", () => {
  test("a key user's attributes pass; type, key, unit, references and a new name do not", () => {
    const add: EditOperation = {
      op: "addField",
      data: "data:kunde.kontakt",
      name: "Fax",
      id: "fax",
      description: "Die Faxnummer",
      values: [{ code: "x" }],
      aliases: ["Telefax"],
      caveats: ["Selten gepflegt"],
    };
    expect(fieldOperation(add)).toBe(add);
    for (const extra of [
      { type: "text" },
      { keyField: true },
      { unit: "EUR" },
      { unitField: "field:kunde.telefon" },
      { references: "data:auftrag" },
    ]) {
      const operation = { ...add, ...extra } as EditOperation;
      expect(fieldOperation(operation), JSON.stringify(extra)).toBeUndefined();
    }
    const element = "field:kunde.telefon";
    for (const set of [{ description: "x" }, { values: [] }, { aliases: [] }, { caveats: [] }]) {
      const operation = { op: "setElementField", element, ...set } as EditOperation;
      expect(fieldOperation(operation), JSON.stringify(set)).toBe(operation);
    }
    for (const set of [{ name: "Tel." }, { type: "text" }, { keyField: true }, { unit: null }]) {
      const operation = { op: "setElementField", element, ...set } as EditOperation;
      expect(fieldOperation(operation), JSON.stringify(set)).toBeUndefined();
    }
    // Another kind of element and another operation are no field operations.
    expect(
      fieldOperation({ op: "setElementField", element: "data:kunde", description: "x" }),
    ).toBeUndefined();
    expect(fieldOperation(maintains("vertrieb"))).toBeUndefined();
  });
});

describe("fieldDepartments and maintainedByOfPlan with field operations (ADR-0041)", () => {
  let model: CompanyModel;
  beforeAll(async () => {
    model = (await compile(FIELDS_WORKSPACE)).model;
  });
  const departmentsOf = (operation: EditOperation) =>
    fieldDepartments(model, fieldOperation(operation) as FieldOperation);

  test("groups by maintainedBy, records by their writers, never local or read data", () => {
    expect(departmentsOf(addTo("data:kunde.kontakt"))).toEqual(["einkauf", "vertrieb"]);
    expect(departmentsOf(addTo("data:kunde.buchhaltung"))).toEqual(["einkauf"]);
    // An object without groups: its object-level maintainedBy; with groups: nobody's.
    expect(departmentsOf(addTo("data:lieferant"))).toEqual(["einkauf"]);
    expect(departmentsOf(addTo("data:kunde"))).toEqual([]);
    // A record a step writes, and its line through `partOf`; a record a step only reads.
    expect(departmentsOf(addTo("data:auftrag"))).toEqual(["vertrieb"]);
    expect(departmentsOf(addTo("data:position"))).toEqual(["vertrieb"]);
    expect(departmentsOf(addTo("data:lieferung"))).toEqual([]);
    // Local data is authorized by its path, never by the exception.
    expect(departmentsOf(addTo("data:vertrieb.notizen"))).toEqual([]);
    // An existing field by the group or record that holds it; an unknown one is nobody's.
    expect(departmentsOf(describeField("field:kunde.telefon"))).toEqual(["einkauf", "vertrieb"]);
    expect(departmentsOf(describeField("field:position.menge"))).toEqual(["vertrieb"]);
    expect(departmentsOf(describeField("field:kunde.unbekannt"))).toEqual([]);
    expect(
      fieldOperationLists(
        [addTo("data:auftrag"), maintains("vertrieb"), addTo("data:kunde.buchhaltung")],
        model,
      ),
    ).toEqual([["einkauf"], ["vertrieb"]]);
  });

  test("a catalog file edited by field operations alone, with each one's departments", () => {
    const operations = [addTo("data:kunde.kontakt"), addTo("data:auftrag"), maintains("vertrieb")];
    expect(
      maintainedByOfPlan(operations, applied([[MASTERDATA], [MASTERDATA], [MASTERDATA]]), [], {
        model,
      }),
    ).toEqual([
      {
        path: MASTERDATA,
        departments: ["vertrieb"],
        fields: [["einkauf", "vertrieb"], ["vertrieb"]],
      },
    ]);
    // Without the model, with an attribute of IT's, or on nobody's data: judged by its path.
    expect(maintainedByOfPlan([addTo("data:auftrag")], applied([[MASTERDATA]]))).toEqual([]);
    const typed = { ...addTo("data:auftrag"), type: "text" } as EditOperation;
    expect(maintainedByOfPlan([typed], applied([[MASTERDATA]]), [], { model })).toEqual([]);
    expect(
      maintainedByOfPlan([addTo("data:lieferung")], applied([[MASTERDATA]]), [], { model }),
    ).toEqual([]);
  });

  test("the replay keeps only catalog field operations: a failing local one cannot drop it", async () => {
    const local = describeField("field:vertrieb.notizen.text");
    const catalog = describeField("field:kunde.telefon");
    const planned: EditOperation[][] = [];
    const changes = await replayMaintainedBy({
      base: new Map(),
      head: new Map([[MASTERDATA, "changed"]]),
      paths: [MASTERDATA],
      operations: [local, catalog],
      baseModel: model,
      apply: async (_files, operations) => {
        planned.push([...operations] as EditOperation[]);
        return { ok: true, ...applied([[MASTERDATA]]) } as never;
      },
    });
    expect(planned).toEqual([[catalog]]);
    expect(changes).toEqual([
      { path: MASTERDATA, departments: [], fields: [["einkauf", "vertrieb"]] },
    ]);
  });

  test("a proposal is listed under the counted department, not the group's other maintainers", () => {
    const lists = [["einkauf", "vertrieb"]];
    const paths = [MASTERDATA];
    // Counted for Vertrieb only (the author's department, or the one it is already listed under).
    expect(proposalScope(paths, [], lists, ["vertrieb"]).departments).toEqual(["vertrieb"]);
    // A department of the scope already counts: nothing more is added.
    expect(proposalScope([...paths, VERTRIEB], [], lists, ["einkauf"]).departments).toEqual([
      "vertrieb",
    ]);
    expect(proposalScope(paths, [], lists, []).departments).toEqual([]);
  });
});
