import {
  EDIT_OPERATION_KINDS,
  type EditOperation,
  MEASURE_FIELDS,
  type MeasureField,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { editFailure, isEditFailure, planOperation } from "../src/index.js";
import { link } from "./link-helpers.js";

const SYSTEMS = "catalog/systems.c4v";
const BROKEN = "catalog/broken.c4v";

/** The variants with a planner (`src/edit/ops/`); extend with every new planner. */
const PLANNED: readonly string[] = [
  "setDescription",
  "mapLocal",
  "promoteLocal",
  "linkStep",
  "setLanePerformer",
  "removeStep",
  "setProcessBpmn",
  "ensureDepartment",
  "addRole",
  "updateRole",
  "addUsage",
  "removeUsage",
  "removeDeclaration",
  "addProcess",
  "setMaintainedBy",
  "addLocalSystem",
  "addLocalInterface",
  "setDepartmentPartOf",
  "setDepartmentSites",
  "setProcessCategory",
  "setProcessCapabilities",
  "addSystem",
  "addInterface",
  "addMasterData",
  "addMasterDataGroup",
  "setElementField",
  "setProperty",
  "addTransactionData",
  "setOrigin",
  "addSite",
  "addCapability",
  "supportCapability",
  "renameProcess",
  "addMeasure",
  "addReport",
  "setMeasureField",
  "setReportField",
  "addField",
  "attributesToFields",
  "setGrain",
  "setPartOf",
  "setSnapshot",
  "addSchema",
  "addTable",
  "addColumn",
  "setSchemaField",
  "setTableField",
  "setColumnField",
  "addValueStream",
  "addStage",
  "setProcessStage",
  "addFollowUp",
  "removeFollowUp",
  "declineHandOff",
  "removeProcess",
  "archiveProcess",
  "restoreProcess",
  "setProcessReviewStatus",
  "addDocument",
  "renameDocument",
  "setDocumentField",
  "removeDocument",
];

const files = {
  [SYSTEMS]: 'system erp "ERP" {\n  category erp\n}\n',
  [BROKEN]: 'system mes "MES" {\n  category mes\n  vendor\n}\n',
};

describe("planOperation", () => {
  test("dispatches to the variant's planner", async () => {
    const linked = await link(files);
    const result = planOperation(linked, {
      op: "setDescription",
      element: "element:erp",
      description: "Neu",
    });
    expect(isEditFailure(result)).toBe(false);
    expect(result).toMatchObject({ files: [{ file: SYSTEMS }], creates: [], deletes: [] });
  });

  test("fails with unsupported_operation for a variant without a planner", async () => {
    const linked = await link(files);
    // Every variant without a planner yet is refused before its fields are read.
    for (const op of EDIT_OPERATION_KINDS.filter((kind) => !PLANNED.includes(kind))) {
      expect(planOperation(linked, { op } as unknown as EditOperation), op).toEqual({
        reason: "unsupported_operation",
        params: { op },
      });
    }
  });

  test("fails with file_has_errors on a file with C4V-SYN-001, other files stay editable", async () => {
    const linked = await link(files);
    expect(linked.diagnostics.map(({ code, source }) => `${code} ${source.file}`)).toContain(
      `C4V-SYN-001 ${BROKEN}`,
    );
    expect(
      planOperation(linked, { op: "setDescription", element: "element:mes", description: "Neu" }),
    ).toEqual({ reason: "file_has_errors", params: { file: BROKEN } });
    expect(
      isEditFailure(
        planOperation(linked, { op: "setDescription", element: "element:erp", description: "x" }),
      ),
    ).toBe(false);
  });

  test("fails with file_has_errors on a file with only C4V-SYN-003 (an unknown character)", async () => {
    const linked = await link({ [SYSTEMS]: 'system erp "ERP" {\n  category erp;\n}\n' });
    expect(linked.diagnostics.map(({ code }) => code)).toEqual(["C4V-SYN-003"]);
    expect(
      planOperation(linked, { op: "setDescription", element: "element:erp", description: "Neu" }),
    ).toEqual({ reason: "file_has_errors", params: { file: SYSTEMS } });
  });

  test("fails with file_has_errors on a statement the parser recovered without its value", async () => {
    const SALES = "departments/vertrieb/vertrieb.c4v";
    const linked = await link({
      [SALES]: [
        'department vertrieb "Vertrieb" {',
        '  measure m "M" {',
        "    unit",
        "    direction",
        "    description",
        "  }",
        "}",
        "",
      ].join("\n"),
    });
    expect(linked.diagnostics.map(({ code }) => code)).toContain("C4V-SYN-001");
    const operations: EditOperation[] = [
      { op: "setMeasureField", measure: "measure:m", unit: "EUR" },
      { op: "setMeasureField", measure: "measure:m", direction: "up" },
      { op: "setMeasureField", measure: "measure:m", description: "Neu" },
      { op: "setDescription", element: "measure:m", description: "Neu" },
    ];
    for (const operation of operations) {
      expect(planOperation(linked, operation), operation.op).toEqual({
        reason: "file_has_errors",
        params: { file: SALES },
      });
    }
  });

  test("setMeasureField plans every field of its closed list, the data links too", async () => {
    const linked = await link({
      "catalog/data.c4v":
        'transactionData auftrag "Auftrag" {\n  field datum "Datum" { type date }\n  field art "Art" { type code }\n  field wert "Wert" { type amount }\n}\n',
      "departments/vertrieb/vertrieb.c4v":
        'department vertrieb "Vertrieb" {\n  measure umsatz "Umsatz"\n  measure quote "Quote"\n}\n',
    });
    const values: Readonly<Record<MeasureField, unknown>> = {
      description: "Fakturierter Wert.",
      unit: "EUR",
      direction: "up",
      target: "+5 %",
      aliases: ["Erlös"],
      caveats: ["Ohne Gutschriften."],
      questions: ["Wie hoch war er?"],
      from: "field:auftrag.wert",
      aggregation: "sum",
      time: ["field:auftrag.datum"],
      overTime: "sum",
      by: [["field:auftrag.art"]],
      where: [{ path: ["field:auftrag.art"], operator: "in", values: ["A"] }],
      formula: { operands: [{ measure: "measure:umsatz" }, { number: "2" }], operators: ["/"] },
    };
    expect(Object.keys(values)).toEqual([...MEASURE_FIELDS]);
    for (const [field, value] of Object.entries(values)) {
      const result = planOperation(linked, {
        op: "setMeasureField",
        measure: "measure:quote",
        [field]: value,
      } as EditOperation);
      expect(isEditFailure(result), field).toBe(false);
      expect(result, field).toMatchObject({
        files: [{ file: "departments/vertrieb/vertrieb.c4v" }],
      });
    }
  });

  test("isEditFailure tells a refusal from a plan", () => {
    expect(isEditFailure(editFailure("not_found", { element: "element:x" }))).toBe(true);
    expect(isEditFailure({ files: [], creates: [], deletes: [], renamedKeys: {} })).toBe(false);
    expect(isEditFailure("erp")).toBe(false);
  });
});
