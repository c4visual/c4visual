import {
  CATALOG_OPERATION_KINDS,
  COLUMN_FIELDS,
  clearsCatalogValue,
  EDIT_FAILURE_REASONS,
  EDIT_OPERATION_KINDS,
  type EditFailureReason,
  type EditOperation,
  type EditOperationKind,
  type EditOperationOf,
  ELEMENT_FIELD_NAMES,
  ELEMENT_FIELDS,
  type ElementField,
  elementFieldKind,
  type FieldType,
  type FieldValue,
  HAND_OFF_OPERATION_KINDS,
  type HistoryRole,
  isCatalogOperationKind,
  isHandOffOperationKind,
  isReviewStatusBatch,
  MEASURE_DATA_LINK_FIELDS,
  MEASURE_FIELDS,
  propertyTargetKind,
  REPORT_FIELDS,
  SCHEMA_FIELDS,
  type SnapshotKind,
  type SqlDialect,
  TABLE_FIELDS,
} from "@c4visual/model";
import { expect, expectTypeOf, test } from "vitest";

test("EDIT_OPERATION_KINDS names every variant of EditOperation, each once", () => {
  expectTypeOf<EditOperation["op"]>().toEqualTypeOf<EditOperationKind>();
  expect(new Set(EDIT_OPERATION_KINDS).size).toBe(EDIT_OPERATION_KINDS.length);
  // ADR-0022's first set, in its order; later variants are appended (ADR-0026: setMaintainedBy).
  expect(EDIT_OPERATION_KINDS).toEqual([
    "setDescription",
    "ensureDepartment",
    "addRole",
    "updateRole",
    "addUsage",
    "removeUsage",
    "addLocalSystem",
    "addLocalInterface",
    "addProcess",
    "removeDeclaration",
    "linkStep",
    "setLanePerformer",
    "removeStep",
    "setProcessBpmn",
    "mapLocal",
    "promoteLocal",
    "setMaintainedBy",
    "setDepartmentPartOf",
    "setDepartmentSites",
    "setProcessCategory",
    "setProcessCapabilities",
    // ADR-0032: the import's catalog operations.
    "addSystem",
    "addInterface",
    // ADR-0032: the Stammdaten matrix's catalog operations.
    "addMasterData",
    "addMasterDataGroup",
    // ADR-0032: updating rows of a re-import.
    "setElementField",
    "setProperty",
    "addTransactionData",
    "setOrigin",
    // ADR-0032 update 2026-11-14: sites, the capability map and its support.
    "addSite",
    "addCapability",
    "supportCapability",
    // 2026-11-17: the interview renames a process.
    "renameProcess",
    // ADR-0022 update 2026-11-28: a department's KPIs and reports.
    "addMeasure",
    "addReport",
    "setMeasureField",
    "setReportField",
    // ADR-0022 update 2026-11-28: fields and the record structure.
    "addField",
    "attributesToFields",
    "setGrain",
    "setPartOf",
    "setSnapshot",
    // ADR-0022 update 2026-11-29: physical schemas, tables and columns.
    "addSchema",
    "addTable",
    "addColumn",
    "setSchemaField",
    "setTableField",
    "setColumnField",
    // ADR-0022 update 2026-12-05: value streams, stages and hand-offs (ADR-0043).
    "addValueStream",
    "addStage",
    "setProcessStage",
    "addFollowUp",
    "removeFollowUp",
    "declineHandOff",
    // ADR-0022 update 2026-12-06: deleting a process.
    "removeProcess",
    // ADR-0022 update 2026-12-06: archiving and restoring a process (#272).
    "archiveProcess",
    "restoreProcess",
    // ADR-0022 update 2026-12-12: a process's review status (#402).
    "setProcessReviewStatus",
  ]);
});

test("value streams and stages are catalog operations, a process's place and hand-offs not", () => {
  expect(CATALOG_OPERATION_KINDS.slice(-2)).toEqual(["addValueStream", "addStage"]);
  for (const op of HAND_OFF_OPERATION_KINDS) {
    expect(isCatalogOperationKind(op), op).toBe(false);
    expect(isHandOffOperationKind(op), op).toBe(true);
  }
  expect(isHandOffOperationKind("addValueStream")).toBe(false);
});

test("the schema operations are catalog operations with closed field lists", () => {
  for (const op of [
    "addSchema",
    "addTable",
    "addColumn",
    "setSchemaField",
    "setTableField",
    "setColumnField",
  ]) {
    expect(isCatalogOperationKind(op), op).toBe(true);
  }
  expect(CATALOG_OPERATION_KINDS.slice(-8, -2)).toEqual([
    "addSchema",
    "addTable",
    "addColumn",
    "setSchemaField",
    "setTableField",
    "setColumnField",
  ]);
  // Append only.
  expect([...SCHEMA_FIELDS]).toEqual(["database", "landing", "dialect", "caveats"]);
  expect([...TABLE_FIELDS]).toEqual(["holds", "loadsFrom", "dbt", "kind", "caveats"]);
  expect([...COLUMN_FIELDS]).toEqual([
    "key",
    "datatype",
    "maps",
    "references",
    "surrogate",
    "history",
    "caveats",
  ]);
  expectTypeOf<EditOperationOf<"addSchema">>().toEqualTypeOf<{
    readonly op: "addSchema";
    readonly name: string;
    readonly system: `element:${string}`;
    readonly id?: string;
    readonly file?: string;
    readonly description?: string;
    readonly database?: string;
    readonly landing?: { readonly database: string; readonly schema: string };
    readonly dialect?: SqlDialect;
    readonly caveats?: readonly string[];
  }>();
  expectTypeOf<EditOperationOf<"setColumnField">>().toEqualTypeOf<{
    readonly op: "setColumnField";
    readonly column: `schema:${string}`;
    readonly key?: boolean;
    readonly datatype?: string | null;
    readonly maps?: readonly `field:${string}`[] | null;
    readonly references?: `schema:${string}` | null;
    readonly surrogate?: boolean;
    readonly history?: HistoryRole | null;
    readonly caveats?: readonly string[];
  }>();
  expectTypeOf<EditOperationOf<"setTableField">["holds"]>().toEqualTypeOf<
    readonly (`data:${string}` | "site" | "legalEntity")[] | undefined
  >();
});

test("the field and record structure operations are catalog operations", () => {
  for (const op of ["addField", "attributesToFields", "setGrain", "setPartOf", "setSnapshot"]) {
    expect(isCatalogOperationKind(op), op).toBe(true);
  }
  expectTypeOf<EditOperationOf<"addField">>().toEqualTypeOf<{
    readonly op: "addField";
    readonly data: `data:${string}`;
    readonly name: string;
    readonly id?: string;
    readonly description?: string;
    readonly type?: FieldType;
    readonly keyField?: boolean;
    readonly unit?: string;
    readonly unitField?: `field:${string}`;
    readonly values?: readonly FieldValue[];
    readonly references?: `data:${string}`;
    readonly aliases?: readonly string[];
    readonly caveats?: readonly string[];
  }>();
  expectTypeOf<EditOperationOf<"attributesToFields">>().toEqualTypeOf<{
    readonly op: "attributesToFields";
    readonly data: `data:${string}`;
  }>();
  expectTypeOf<EditOperationOf<"setGrain">>().toEqualTypeOf<{
    readonly op: "setGrain";
    readonly data: `data:${string}`;
    readonly grain: string | null;
  }>();
  expectTypeOf<EditOperationOf<"setPartOf">>().toEqualTypeOf<{
    readonly op: "setPartOf";
    readonly data: `data:${string}`;
    readonly partOf: `data:${string}` | null;
  }>();
  expectTypeOf<EditOperationOf<"setSnapshot">>().toEqualTypeOf<{
    readonly op: "setSnapshot";
    readonly data: `data:${string}`;
    readonly snapshot: SnapshotKind | null;
  }>();
});

test("the KPI and report operations are department operations with closed field lists", () => {
  for (const op of ["addMeasure", "addReport", "setMeasureField", "setReportField"]) {
    expect(isCatalogOperationKind(op), op).toBe(false);
  }
  // Append only: the business statements, then the data links.
  expect([...MEASURE_FIELDS]).toEqual([
    "description",
    "unit",
    "direction",
    "target",
    "aliases",
    "caveats",
    "questions",
    "from",
    "aggregation",
    "time",
    "overTime",
    "by",
    "where",
    "formula",
  ]);
  expect(MEASURE_FIELDS.slice(7)).toEqual([...MEASURE_DATA_LINK_FIELDS]);
  expect([...REPORT_FIELDS]).toEqual([
    "system",
    "measures",
    "recipients",
    "schedule",
    "description",
    "aliases",
  ]);
  expectTypeOf<EditOperationOf<"setReportField">>().toEqualTypeOf<{
    readonly op: "setReportField";
    readonly report: `report:${string}`;
    readonly system?: `element:${string}` | null;
    readonly measures?: readonly `measure:${string}`[];
    readonly recipients?: readonly (`role:${string}` | `element:${string}` | `org:${string}`)[];
    readonly schedule?: string | null;
    readonly description?: string | null;
    readonly aliases?: readonly string[];
  }>();
});

test("addSite, addCapability and supportCapability are catalog operations (ADR-0032)", () => {
  expectTypeOf<EditOperationOf<"addSite">>().toEqualTypeOf<{
    readonly op: "addSite";
    readonly name: string;
    readonly id?: string;
    readonly city?: string;
  }>();
  expectTypeOf<EditOperationOf<"addCapability">>().toEqualTypeOf<{
    readonly op: "addCapability";
    readonly name: string;
    readonly id?: string;
    readonly parent?: `capability:${string}`;
    readonly description?: string;
  }>();
  expectTypeOf<EditOperationOf<"supportCapability">>().toEqualTypeOf<{
    readonly op: "supportCapability";
    readonly element: `element:${string}`;
    readonly capability: `capability:${string}`;
  }>();
  for (const op of ["addSite", "addCapability", "supportCapability"]) {
    expect(CATALOG_OPERATION_KINDS).toContain(op);
  }
});

test("addTransactionData and setOrigin are catalog operations on transaction data (ADR-0032)", () => {
  expectTypeOf<EditOperationOf<"addTransactionData">>().toEqualTypeOf<{
    readonly op: "addTransactionData";
    readonly name: string;
    readonly id?: string;
    readonly origin?: `element:${string}`;
  }>();
  expectTypeOf<EditOperationOf<"setOrigin">>().toEqualTypeOf<{
    readonly op: "setOrigin";
    readonly data: `data:${string}`;
    readonly origin: `element:${string}`;
  }>();
  expect(CATALOG_OPERATION_KINDS).toContain("addTransactionData");
  expect(CATALOG_OPERATION_KINDS).toContain("setOrigin");
});

test("setMaintainedBy names a data group, a department and the direction (ADR-0026)", () => {
  expectTypeOf<EditOperationOf<"setMaintainedBy">>().toEqualTypeOf<{
    readonly op: "setMaintainedBy";
    readonly group: `data:${string}`;
    readonly department: `org:${string}`;
    readonly maintains: boolean;
  }>();
});

test("EditOperationOf picks one variant by name", () => {
  expectTypeOf<EditOperationOf<"removeStep">>().toEqualTypeOf<{
    readonly op: "removeStep";
    readonly process: `process:${string}`;
    readonly step: string;
  }>();
});

test("EDIT_FAILURE_REASONS is the closed list of ADR-0022", () => {
  expectTypeOf<EditFailureReason>().toEqualTypeOf<(typeof EDIT_FAILURE_REASONS)[number]>();
  expect(EDIT_FAILURE_REASONS).toEqual([
    "not_found",
    "wrong_kind",
    "not_department_owned",
    "id_taken",
    "file_has_errors",
    "depends_on_local",
    "part_references",
    "shadowed_reference",
    "unsupported_operation",
    "invalid_id",
    "name_required",
    "invalid_text",
    "file_exists",
    "duplicate_declaration",
    "archived_process",
    "own_review_scale",
  ]);
});

test("a review status batch is exactly one setProcessReviewStatus (ADR-0046)", () => {
  const status = {
    op: "setProcessReviewStatus",
    process: "process:o2c",
    status: "approved",
  } as const;
  const archive = { op: "archiveProcess", process: "process:o2c" } as const;
  expect(isReviewStatusBatch([status])).toBe(true);
  expect(isReviewStatusBatch([{ ...status, status: null }])).toBe(true);
  expect(isReviewStatusBatch([])).toBe(false);
  expect(isReviewStatusBatch([status, status])).toBe(false);
  expect(isReviewStatusBatch([status, archive])).toBe(false);
  expect(isReviewStatusBatch([archive])).toBe(false);
});

test("the closed field list per kind (ADR-0032) and the kind a key addresses", () => {
  expect(ELEMENT_FIELDS).toEqual({
    system: [
      "name",
      "category",
      "vendor",
      "owner",
      "level",
      "sites",
      "external",
      "url",
      "tags",
      "description",
    ],
    interface: [
      "name",
      "protocol",
      "format",
      "trigger",
      "middleware",
      "carries",
      "owner",
      "description",
    ],
    masterData: ["name", "key", "owner", "consumers", "attributes"],
    attributeGroup: ["name", "consumers", "attributes"],
    capability: ["name"],
    // A field's statements one to one (ADR-0041).
    field: [
      "name",
      "description",
      "type",
      "keyField",
      "unit",
      "unitField",
      "values",
      "references",
      "aliases",
      "caveats",
    ],
  });
  // `leading` stays out (ADR-0005), `maintainedBy` is setMaintainedBy's (ADR-0026).
  expect(ELEMENT_FIELD_NAMES).not.toContain("leading");
  expect(ELEMENT_FIELD_NAMES).not.toContain("maintainedBy");
  expect(new Set(ELEMENT_FIELD_NAMES).size).toBe(ELEMENT_FIELD_NAMES.length);
  // Every field is an optional property of SetElementField.
  expectTypeOf<ElementField>().toEqualTypeOf<
    Exclude<keyof EditOperationOf<"setElementField">, "op" | "element">
  >();
  expect(elementFieldKind("element:erp")).toBe("system");
  expect(elementFieldKind("interface:auftrag")).toBe("interface");
  expect(elementFieldKind("data:material")).toBe("masterData");
  expect(elementFieldKind("data:material.dispo")).toBe("attributeGroup");
  expect(elementFieldKind("field:kunde.nummer")).toBe("field");
  expect(elementFieldKind("field:einkauf.bewertung.note")).toBe("field");
  for (const key of [
    "element:erp.pps",
    "interface:vertrieb.mail",
    "data:a.b.c",
    "org:it",
    "field:kunde",
    "field:a.b.c.d",
    "x",
  ]) {
    expect(elementFieldKind(key), key).toBeUndefined();
  }
  expect(CATALOG_OPERATION_KINDS).toContain("setElementField");
  expect(CATALOG_OPERATION_KINDS).toContain("setProperty");
});

test("setProperty also addresses capabilities, modules and the org structure", () => {
  expect(propertyTargetKind("element:erp")).toBe("system");
  expect(propertyTargetKind("interface:auftrag")).toBe("interface");
  expect(propertyTargetKind("data:material")).toBe("masterData");
  expect(propertyTargetKind("data:material.dispo")).toBe("attributeGroup");
  expect(propertyTargetKind("capability:vertrieb")).toBe("capability");
  expect(propertyTargetKind("element:erp.pps")).toBe("module");
  expect(propertyTargetKind("org:werk_a")).toBe("org");
  // A field's `properties`: the field keys of setElementField.
  expect(propertyTargetKind("field:kunde.nummer")).toBe("field");
  for (const key of [
    "element:erp.app.api",
    "capability:a.b",
    "org:it.leitung",
    "role:it.admin",
    "process:o2c",
    "x",
  ]) {
    expect(propertyTargetKind(key), key).toBeUndefined();
  }
});

test("clearsCatalogValue: null or an empty list on setElementField, null on setProperty", () => {
  expect(clearsCatalogValue({ op: "setElementField", element: "element:erp", vendor: null })).toBe(
    true,
  );
  expect(clearsCatalogValue({ op: "setElementField", element: "element:erp", tags: [] })).toBe(
    true,
  );
  expect(clearsCatalogValue({ op: "setElementField", element: "element:erp", vendor: "SAP" })).toBe(
    false,
  );
  expect(
    clearsCatalogValue({ op: "setElementField", element: "element:erp", external: false }),
  ).toBe(false);
  expect(
    clearsCatalogValue({ op: "setProperty", element: "element:erp", key: "a", value: null }),
  ).toBe(true);
  expect(
    clearsCatalogValue({ op: "setProperty", element: "element:erp", key: "a", value: "b" }),
  ).toBe(false);
  expect(
    clearsCatalogValue({ op: "setDescription", element: "element:erp", description: null }),
  ).toBe(false);
  // The record structure operations clear a statement with null.
  expect(clearsCatalogValue({ op: "setGrain", data: "data:rechnung", grain: null })).toBe(true);
  expect(clearsCatalogValue({ op: "setGrain", data: "data:rechnung", grain: "Je Position" })).toBe(
    false,
  );
  expect(clearsCatalogValue({ op: "setPartOf", data: "data:position", partOf: null })).toBe(true);
  expect(
    clearsCatalogValue({ op: "setPartOf", data: "data:position", partOf: "data:rechnung" }),
  ).toBe(false);
  expect(clearsCatalogValue({ op: "setSnapshot", data: "data:bestand", snapshot: null })).toBe(
    true,
  );
  expect(
    clearsCatalogValue({ op: "setSnapshot", data: "data:bestand", snapshot: "periodic" }),
  ).toBe(false);
  // The schema setters clear with null, an empty list or a flag set to false.
  for (const operation of [
    { op: "setSchemaField", schema: "schema:erp_dbo", database: null },
    { op: "setTableField", table: "schema:erp_dbo.kopf", holds: [] },
    { op: "setColumnField", column: "schema:erp_dbo.kopf.nr", key: false },
    { op: "setColumnField", column: "schema:erp_dbo.kopf.nr", maps: null },
  ] as const) {
    expect(clearsCatalogValue(operation), JSON.stringify(operation)).toBe(true);
  }
  for (const operation of [
    { op: "setSchemaField", schema: "schema:erp_dbo", database: "ERPDB" },
    { op: "setTableField", table: "schema:erp_dbo.kopf", holds: ["site"] },
    { op: "setColumnField", column: "schema:erp_dbo.kopf.nr", key: true },
    { op: "addColumn", table: "schema:erp_dbo.kopf", name: "NR", key: false },
  ] as const) {
    expect(clearsCatalogValue(operation), JSON.stringify(operation)).toBe(false);
  }
});
