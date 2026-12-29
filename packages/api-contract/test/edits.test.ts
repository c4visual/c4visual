import {
  CommitEditsRequest,
  CommitEditsResponse,
  CommitOperationsToProposalRequest,
  CommitToProposalBody,
  CommitToProposalRequest,
  CreateOperationsProposalRequest,
  CreateProposalBody,
  CreateProposalRequest,
  EDIT_LIMITS,
  EditableRef,
  EditFailureSchema,
  EditOperationSchema,
  EditPreview,
  EditsChangedDetails,
  EditTargetParams,
  InterviewLinkStepSchema,
  InterviewOperationSchema,
  InterviewRemoveStepSchema,
  InterviewSetMeasureFieldSchema,
  InvalidEditDetails,
  OperationSummarySchema,
  PlanHash,
  PreviewEditsRequest,
  SYSTEM_CATEGORY_DESCRIPTION,
} from "@c4visual/api-contract";
import {
  COLUMN_FIELDS,
  type ColumnField,
  EDIT_FAILURE_REASONS,
  EDIT_OPERATION_KINDS,
  type EditFailure,
  type EditOperation,
  type EditOperationKind,
  ELEMENT_FIELD_NAMES,
  ELEMENT_FIELDS,
  type ElementField,
  type ElementFieldKind,
  elementFieldKind,
  KNOWN_SYSTEM_CATEGORIES,
  MEASURE_DATA_LINK_FIELDS,
  MEASURE_FIELDS,
  type MeasureField,
  type OperationSummary,
  propertyTargetKind,
  REPORT_FIELDS,
  type ReportField,
  SCHEMA_FIELDS,
  type SchemaField,
  SOFT_KEYWORDS,
  TABLE_FIELDS,
  type TableField,
} from "@c4visual/model";
import { describe, expect, expectTypeOf, test } from "vitest";
import { toJSONSchema, type z } from "zod";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const PARENT = "89abcdef0123456789abcdef0123456789abcdef";
const HASH = "3f1c0a528d7e4c1b9a632b7f4e0d9c11";

describe("EditOperationSchema", () => {
  test("parses exactly the model's EditOperation", () => {
    expectTypeOf<z.output<typeof EditOperationSchema>>().toEqualTypeOf<EditOperation>();
    expectTypeOf<z.output<typeof OperationSummarySchema>>().toEqualTypeOf<OperationSummary>();
    expectTypeOf<z.output<typeof EditFailureSchema>>().toEqualTypeOf<EditFailure>();
  });

  test("addProcess accepts optional strict step identifiers without opening nested fields", () => {
    const operation = { op: "addProcess", department: "org:vertrieb", name: "Order" };
    const steps = [{ name: "Request", id: "Task_Request" }, { name: "Approve" }];
    expect(EditOperationSchema.parse({ ...operation, steps })).toEqual({ ...operation, steps });
    for (const id of [
      "",
      "bad-id",
      "1bad",
      "prüfen",
      "system",
      "manual",
      "step",
      "count",
      "x".repeat(EDIT_LIMITS.identifier + 1),
    ]) {
      expect(
        EditOperationSchema.safeParse({ ...operation, steps: [{ name: "Request", id }] }).success,
      ).toBe(false);
    }
    expect(
      EditOperationSchema.safeParse({
        ...operation,
        steps: [{ name: "Request", id: "Task_Request", surprise: true }],
      }).success,
    ).toBe(false);
  });

  test("has one option per operation name", () => {
    const names = EditOperationSchema.options.map((option) => option.unwrap().shape.op.value);
    expect(names).toEqual([...EDIT_OPERATION_KINDS]);
  });

  // One accepted and one refused operation per variant (ADR-0022, Consequences). The refused one
  // breaks a rule of the schema: a key of the wrong namespace or depth, a text limit, an unknown
  // field, a cross-field rule.
  const cases: Readonly<
    Record<EditOperationKind, { readonly accept: EditOperation; readonly reject: unknown }>
  > = {
    setDescription: {
      accept: {
        op: "setDescription",
        element: "element:erp.pps",
        description: "Produktionsplanung\n\tmit Feinplanung",
      },
      reject: { op: "setDescription", element: "erp.pps", description: "PPS" },
    },
    ensureDepartment: {
      accept: { op: "ensureDepartment", department: "org:vertrieb", name: "Vertrieb" },
      reject: { op: "ensureDepartment", department: "org:vertrieb.innendienst", name: "x" },
    },
    addRole: {
      accept: {
        op: "addRole",
        department: "org:vertrieb",
        name: "Innendienst",
        id: "innendienst",
        count: 4,
        description: "Auftragserfassung",
        uses: [{ target: "element:erp.vertrieb" }, { target: "element:dms", purpose: "Ablage" }],
      },
      reject: {
        op: "addRole",
        department: "org:vertrieb",
        name: "Innendienst",
        uses: [{ target: "element:erp" }, { target: "element:erp" }],
      },
    },
    updateRole: {
      accept: { op: "updateRole", role: "role:vertrieb.innendienst", count: null },
      reject: { op: "updateRole", role: "role:vertrieb.innendienst" },
    },
    addUsage: {
      accept: {
        op: "addUsage",
        by: "role:vertrieb.innendienst",
        target: "element:crm",
        purpose: "Angebote",
      },
      reject: { op: "addUsage", by: "element:crm", target: "element:dms" },
    },
    removeUsage: {
      accept: { op: "removeUsage", by: "org:vertrieb", target: "element:dms" },
      reject: { op: "removeUsage", by: "org:vertrieb", target: "data:kunde" },
    },
    addLocalSystem: {
      accept: {
        op: "addLocalSystem",
        department: "org:vertrieb",
        name: "Angebotsliste.xlsx",
        category: "spreadsheet",
        external: false,
        usedBy: ["org:vertrieb", "role:vertrieb.innendienst"],
      },
      reject: {
        op: "addLocalSystem",
        department: "org:vertrieb",
        name: "Angebotsliste.xlsx",
        usedBy: ["role:einkauf.einkaeufer"],
      },
    },
    addLocalInterface: {
      accept: {
        op: "addLocalInterface",
        department: "org:vertrieb",
        name: "Angebote ins ERP",
        source: "element:crm",
        target: "element:erp",
        protocol: "manual",
        format: "xlsx",
        trigger: { kind: "schedule", schedule: "wöchentlich" },
        carries: ["data:angebot"],
      },
      reject: {
        op: "addLocalInterface",
        department: "org:vertrieb",
        name: "Angebote ins ERP",
        source: "element:crm",
        target: "element:erp",
        trigger: { kind: "hourly" },
      },
    },
    addProcess: {
      accept: {
        op: "addProcess",
        department: "org:vertrieb",
        name: "Reklamation",
        bpmn: "departments/vertrieb/processes/reklamation.bpmn",
        steps: [
          { name: "Reklamation erfassen", system: "element:crm", writes: ["data:reklamation"] },
          { name: "Gutschrift", reads: ["data:reklamation"] },
        ],
      },
      reject: {
        op: "addProcess",
        department: "org:vertrieb",
        name: "Reklamation",
        bpmn: "catalog/reklamation.bpmn",
      },
    },
    removeDeclaration: {
      accept: { op: "removeDeclaration", element: "element:vertrieb.angebotsliste" },
      reject: { op: "removeDeclaration", element: "element:erp" },
    },
    linkStep: {
      accept: {
        op: "linkStep",
        process: "process:o2c",
        step: "sid-4F2A-91C3",
        system: "element:erp.vertrieb",
        reads: ["data:angebot", "data:kunde"],
        writes: [],
        performer: null,
        manual: false,
        calls: "process:ware_pruefen",
      },
      reject: { op: "linkStep", process: "process:o2c", step: "Task Auftrag" },
    },
    setLanePerformer: {
      accept: {
        op: "setLanePerformer",
        process: "process:o2c",
        lane: "Lane_Innendienst",
        performer: "role:vertrieb.innendienst",
      },
      reject: {
        op: "setLanePerformer",
        process: "process:o2c",
        lane: "Lane_Innendienst",
        performer: "data:kunde",
      },
    },
    removeStep: {
      accept: { op: "removeStep", process: "process:o2c", step: "Task_Alt" },
      reject: { op: "removeStep", process: "process:vertrieb.o2c", step: "Task_Alt" },
    },
    setProcessBpmn: {
      accept: { op: "setProcessBpmn", process: "process:p2p", bpmn: null },
      reject: {
        op: "setProcessBpmn",
        process: "process:p2p",
        bpmn: "departments/einkauf/processes/p2p.c4v",
      },
    },
    mapLocal: {
      accept: {
        op: "mapLocal",
        local: "element:einkauf.lieferantenbewertung",
        target: "element:qms",
      },
      reject: { op: "mapLocal", local: "element:einkauf.lieferantenbewertung", target: "data:x" },
    },
    promoteLocal: {
      accept: {
        op: "promoteLocal",
        local: "element:einkauf.lieferantenbewertung",
        file: "catalog/systems.c4v",
        id: "lieferantenbewertung_2",
      },
      reject: { op: "promoteLocal", local: "element:erp" },
    },
    setDepartmentPartOf: {
      accept: { op: "setDepartmentPartOf", department: "org:d", partOf: "org:parent" },
      reject: { op: "setDepartmentPartOf", department: "org:d", partOf: "element:erp" },
    },
    setDepartmentSites: {
      accept: { op: "setDepartmentSites", department: "org:d", sites: [] },
      reject: { op: "setDepartmentSites", department: "org:d", sites: null },
    },
    setProcessCategory: {
      accept: { op: "setProcessCategory", process: "process:p", category: "support" },
      reject: { op: "setProcessCategory", process: "process:p", category: "event" },
    },
    setProcessCapabilities: {
      accept: {
        op: "setProcessCapabilities",
        process: "process:p",
        capabilities: ["capability:sales"],
      },
      reject: { op: "setProcessCapabilities", process: "process:p", capabilities: ["org:d"] },
    },
    setMaintainedBy: {
      accept: {
        op: "setMaintainedBy",
        group: "data:kunde.kontakt",
        department: "org:vertrieb",
        maintains: true,
      },
      reject: {
        op: "setMaintainedBy",
        group: "element:crm",
        department: "org:vertrieb",
        maintains: true,
      },
    },
    addSystem: {
      accept: {
        op: "addSystem",
        name: "MES",
        id: "mes",
        file: "catalog/werk-a/systems.c4v",
        category: "mes",
        vendor: "Beispiel MES GmbH",
        owner: "org:it",
        level: 3,
        sites: ["org:werk_a", "org:werk_b"],
        external: false,
        description: "Feinplanung\nund BDE",
        url: "https://mes.muster.example",
        tags: ["geschäftskritisch", "Werk B"],
      },
      reject: { op: "addSystem", name: "MES", level: 5 },
    },
    addInterface: {
      accept: {
        op: "addInterface",
        name: "Lieferavis",
        id: "erp_kunde_lieferavis",
        file: "catalog/interfaces.c4v",
        source: "element:erp",
        target: "element:kunde",
        bidirectional: false,
        protocol: "as2",
        format: "edifact",
        trigger: { kind: "event" },
        carries: ["data:lieferschein"],
        middleware: "element:edi",
        owner: "org:it",
        description: "EDIFACT DESADV",
      },
      reject: {
        op: "addInterface",
        name: "Lieferavis",
        source: "element:erp",
        target: "element:kunde",
        middleware: "data:lieferschein",
      },
    },
    addMasterData: {
      accept: {
        op: "addMasterData",
        name: "Materialstamm",
        id: "material",
        key: "Materialnummer",
        owner: "org:produktion",
      },
      reject: { op: "addMasterData", name: "Materialstamm", owner: "role:produktion.leitung" },
    },
    addMasterDataGroup: {
      accept: {
        op: "addMasterDataGroup",
        object: "data:material",
        id: "dispo",
        name: "Dispositionsdaten",
        leading: "element:erp",
        maintainedBy: ["org:produktion"],
        consumers: ["element:mes", "element:wms"],
        attributes: ["Dispositionsverfahren", "Losgröße"],
      },
      reject: { op: "addMasterDataGroup", object: "data:material", name: "Dispositionsdaten" },
    },
    setElementField: {
      accept: { op: "setElementField", element: "element:erp", vendor: "SAP" },
      reject: { op: "setElementField", element: "interface:auftrag", vendor: "SAP" },
    },
    setProperty: {
      accept: {
        op: "setProperty",
        element: "data:material.dispo",
        key: "contract_end",
        value: "2027-12-31",
      },
      reject: { op: "setProperty", element: "role:it.admin", key: "lifecycle", value: "active" },
    },
    addTransactionData: {
      accept: {
        op: "addTransactionData",
        name: "Kundenauftrag",
        id: "kundenauftrag",
        origin: "element:erp",
      },
      reject: { op: "addTransactionData", name: "Kundenauftrag", origin: "data:material" },
    },
    setOrigin: {
      accept: { op: "setOrigin", data: "data:kundenauftrag", origin: "element:erp.sd" },
      reject: { op: "setOrigin", data: "data:material.dispo", origin: "element:erp" },
    },
    addSite: {
      accept: { op: "addSite", name: "Werk A", id: "werk_a", city: "Musterstadt" },
      reject: { op: "addSite", name: "Werk A", id: "site" },
    },
    addCapability: {
      accept: {
        op: "addCapability",
        name: "Beschaffung",
        id: "beschaffung",
        parent: "capability:supply_chain",
        description: "Einkauf von Material",
      },
      reject: { op: "addCapability", name: "Beschaffung", parent: "element:erp" },
    },
    supportCapability: {
      accept: {
        op: "supportCapability",
        element: "element:erp.pps",
        capability: "capability:produktionsplanung",
      },
      reject: {
        op: "supportCapability",
        element: "element:erp.app.api",
        capability: "capability:produktionsplanung",
      },
    },
    renameProcess: {
      accept: { op: "renameProcess", process: "process:p", name: "Sonderbedarf bestellen" },
      reject: { op: "renameProcess", process: "process:p", name: "Zeile\nzwei" },
    },
    addMeasure: {
      accept: {
        op: "addMeasure",
        department: "org:controlling",
        name: "Nettoumsatz",
        id: "nettoumsatz",
        description: "Fakturierter Nettowert\nnach Gutschriften.",
        unit: "EUR",
        direction: "up",
        target: "≥ 95 %",
        aliases: ["Umsatz", "Net sales"],
        caveats: ["Gutschriften mindern den Monat."],
        questions: ["Wie hoch war der Nettoumsatz im letzten Quartal?"],
      },
      reject: { op: "addMeasure", department: "org:controlling", name: "DSO", direction: "left" },
    },
    addReport: {
      accept: {
        op: "addReport",
        department: "org:controlling",
        name: "Monatsbericht",
        id: "monatsbericht",
        system: "element:bi",
        measures: ["measure:nettoumsatz", "measure:dso"],
        recipients: ["org:geschaeftsfuehrung", "role:controlling.controller", "element:hausbank"],
        schedule: "monatlich, 3. Werktag",
        description: "Kennzahlen des Vormonats.",
        aliases: ["Monatsreport"],
      },
      reject: {
        op: "addReport",
        department: "org:controlling",
        name: "Monatsbericht",
        measures: ["process:o2c"],
      },
    },
    setMeasureField: {
      accept: { op: "setMeasureField", measure: "measure:dso", unit: null },
      reject: { op: "setMeasureField", measure: "measure:dso", unit: "Tage", target: "30" },
    },
    setReportField: {
      accept: { op: "setReportField", report: "report:monatsbericht", schedule: "monatlich" },
      reject: { op: "setReportField", report: "measure:dso", schedule: "monatlich" },
    },
    addField: {
      accept: {
        op: "addField",
        data: "data:kunde.kontakt",
        name: "Branche",
        id: "branche",
        description: "Die Branche des Kunden.",
        type: "code",
        keyField: false,
        values: [{ code: "MB", label: "Maschinenbau" }, { code: "SO" }],
        references: "data:branche",
        aliases: ["Industry"],
        caveats: ["Nur für Neukunden gepflegt."],
      },
      reject: {
        op: "addField",
        data: "data:rechnung",
        name: "Nettowert",
        unit: "EUR",
        unitField: "field:rechnung.waehrung",
      },
    },
    attributesToFields: {
      accept: { op: "attributesToFields", data: "data:material.dispo" },
      reject: { op: "attributesToFields", data: "element:erp" },
    },
    setGrain: {
      accept: { op: "setGrain", data: "data:rechnungsposition", grain: "Eine Zeile je Position" },
      reject: { op: "setGrain", data: "data:rechnungsposition", grain: "Eine\nZeile" },
    },
    setPartOf: {
      accept: { op: "setPartOf", data: "data:rechnungsposition", partOf: null },
      reject: { op: "setPartOf", data: "data:rechnungsposition", partOf: "element:erp" },
    },
    setSnapshot: {
      accept: { op: "setSnapshot", data: "data:lagerbestand", snapshot: "periodic" },
      reject: { op: "setSnapshot", data: "data:lagerbestand", snapshot: "accumulating" },
    },
    addSchema: {
      accept: {
        op: "addSchema",
        name: "dbo",
        system: "element:erp.db",
        id: "erp_dbo",
        file: "catalog/schemas/erp.c4v",
        database: "ERPDB",
        landing: { database: "BIDW", schema: "raw_erp" },
        dialect: "tsql",
        caveats: ["Nächtlich geladen."],
      },
      reject: { op: "addSchema", name: "dbo", system: "element:erp", file: "departments/x/s.c4v" },
    },
    addTable: {
      accept: {
        op: "addTable",
        schema: "schema:erp_dbo",
        name: "RECHNUNGSKOPF",
        holds: ["data:rechnung", "site"],
        loadsFrom: ["schema:erp_dbo.rechnungsposition"],
        dbt: "fct_umsatz",
        columns: [
          {
            name: "RECHNUNG_NR",
            key: true,
            datatype: "NVARCHAR(10)",
            maps: ["field:rechnung.nummer"],
          },
          { name: "KUNDE_KEY", references: "schema:erp_report.dim_kunde.kunde_key" },
        ],
      },
      reject: {
        op: "addTable",
        schema: "schema:erp_dbo",
        name: "RECHNUNGSKOPF",
        columns: [{ name: "NR" }, { name: "NR" }],
      },
    },
    addColumn: {
      accept: {
        op: "addColumn",
        table: "schema:erp_report.dim_kunde",
        name: "GUELTIG_AB",
        datatype: "DATE",
        history: "from",
      },
      reject: { op: "addColumn", table: "schema:erp_report", name: "GUELTIG_AB" },
    },
    setSchemaField: {
      accept: { op: "setSchemaField", schema: "schema:erp_dbo", landing: null },
      reject: { op: "setSchemaField", schema: "schema:erp_dbo", dialect: "mysql" },
    },
    setTableField: {
      accept: { op: "setTableField", table: "schema:erp_report.dim_datum", kind: "date" },
      reject: { op: "setTableField", table: "schema:erp_report.dim_datum", kind: "fact" },
    },
    setColumnField: {
      accept: { op: "setColumnField", column: "schema:erp_report.umsatz.datum", maps: null },
      reject: {
        op: "setColumnField",
        column: "schema:erp_report.umsatz.datum",
        key: true,
        surrogate: true,
      },
    },
    // Value streams (ADR-0043, spec 1.3).
    addValueStream: {
      accept: {
        op: "addValueStream",
        name: "Order-to-Cash",
        id: "o2c",
        stages: [{ name: "Angebot" }, { name: "Auftrag", id: "auftrag" }],
      },
      reject: { op: "addValueStream", name: "O2C", stages: [{ name: "A", order: 1 }] },
    },
    addStage: {
      accept: {
        op: "addStage",
        valueStream: "valueStream:o2c",
        name: "Versand",
        before: "stage:o2c.faktura",
      },
      reject: { op: "addStage", valueStream: "stage:o2c.auftrag", name: "Versand" },
    },
    setProcessStage: {
      accept: {
        op: "setProcessStage",
        process: "process:o2c",
        valueStream: "valueStream:o2c",
        stage: null,
      },
      reject: {
        op: "setProcessStage",
        process: "process:o2c",
        valueStream: "valueStream:o2c",
        stage: "stage:auftrag",
      },
    },
    addFollowUp: {
      accept: { op: "addFollowUp", process: "process:o2c", followUp: "process:p2p" },
      reject: { op: "addFollowUp", process: "process:o2c", followUp: "org:einkauf" },
    },
    removeFollowUp: {
      accept: { op: "removeFollowUp", process: "process:o2c", followUp: "process:p2p" },
      reject: { op: "removeFollowUp", process: "process:o2c" },
    },
    declineHandOff: {
      accept: { op: "declineHandOff", process: "process:o2c", followUp: "process:p2p" },
      reject: { op: "declineHandOff", process: "process:vertrieb.o2c", followUp: "process:p2p" },
    },
    removeProcess: {
      accept: { op: "removeProcess", process: "process:o2c", removeReferences: true },
      reject: { op: "removeProcess", process: "process:o2c", removeReferences: "yes" },
    },
    archiveProcess: {
      accept: { op: "archiveProcess", process: "process:o2c" },
      reject: { op: "archiveProcess", process: "process:o2c", lifecycle: "end_of_life" },
    },
    restoreProcess: {
      accept: { op: "restoreProcess", process: "process:o2c" },
      reject: { op: "restoreProcess", process: "org:vertrieb" },
    },
    setProcessReviewStatus: {
      accept: { op: "setProcessReviewStatus", process: "process:o2c", status: "approved" },
      reject: { op: "setProcessReviewStatus", process: "process:o2c", status: "done" },
    },
    addDocument: {
      accept: {
        op: "addDocument",
        department: "org:einkauf",
        name: "Bestellung anlegen",
        kind: "work_instruction",
        file: "departments/einkauf/anleitungen/bestellen.md",
        describes: [{ target: "process:p2p", step: "Task_Bestellen" }],
      },
      reject: { op: "addDocument", name: "Ohne Text", kind: "system_guide" },
    },
    renameDocument: {
      accept: { op: "renameDocument", document: "document:erp_fehler", name: "ERP-Fehler" },
      reject: { op: "renameDocument", document: "process:p2p", name: "ERP-Fehler" },
    },
    setDocumentField: {
      accept: { op: "setDocumentField", document: "document:einkauf.bestellen", describes: [] },
      reject: {
        op: "setDocumentField",
        document: "document:einkauf.bestellen",
        kind: "test_case",
        url: "https://dms.example/1",
      },
    },
    removeDocument: {
      accept: { op: "removeDocument", document: "document:einkauf.bestellen" },
      reject: { op: "removeDocument", document: "einkauf.bestellen" },
    },
  };

  test("a document has either a Markdown file or an address, and describes what `describes` takes", () => {
    const add = { op: "addDocument", name: "X", kind: "system_guide" };
    const accepts = (more: object) => EditOperationSchema.safeParse({ ...add, ...more }).success;
    const url = "https://dms.example/1";
    expect(
      accepts({ url, describes: [{ target: "interface:edi" }, { target: "element:erp.pps" }] }),
    ).toBe(true);
    expect(accepts({ url, file: "catalog/x.md" })).toBe(false);
    const step = { target: "process:p2p", step: "a" };
    expect(
      accepts({ url, describes: [step, { ...step, step: "b" }, { target: "process:p2p" }] }),
    ).toBe(true);
    expect(accepts({ url, describes: [step, step] })).toBe(false);
    for (const file of [
      "catalog/x.docx",
      "README.md",
      "departments/a/../b/x.md",
      "/catalog/x.md",
    ]) {
      expect(accepts({ file }), file).toBe(false);
    }
    for (const target of ["role:einkauf.x", "document:x", "process:a.b"]) {
      expect(accepts({ url, describes: [{ target }] }), target).toBe(false);
    }
  });

  test("the answer for documents that lose their last line: keys of documents, never the interview's", () => {
    const step = { op: "removeStep", process: "process:o2c", step: "Task_Alt" };
    expect(InterviewRemoveStepSchema.parse(step)).toEqual(step);
    for (const field of ["keepDocuments", "removeDocuments"]) {
      const answered = { ...step, [field]: ["document:vertrieb.alt"] };
      expect(EditOperationSchema.parse(answered)).toEqual(answered);
      expect(InterviewRemoveStepSchema.safeParse(answered).success).toBe(false);
      const process = {
        op: "removeProcess",
        process: "process:o2c",
        [field]: ["document:vertrieb.alt"],
      };
      expect(EditOperationSchema.parse(process)).toEqual(process);
      expect(EditOperationSchema.safeParse({ ...step, [field]: ["process:o2c"] }).success).toBe(
        false,
      );
    }
  });

  test("setProcessReviewStatus: removes the status with null, never without the field", () => {
    const remove = { op: "setProcessReviewStatus", process: "process:o2c", status: null };
    expect(EditOperationSchema.parse(remove)).toEqual(remove);
    expect(
      EditOperationSchema.safeParse({ op: "setProcessReviewStatus", process: "process:o2c" })
        .success,
    ).toBe(false);
    expect(
      EditOperationSchema.safeParse({
        op: "addProcess",
        department: "org:vertrieb",
        name: "Neu",
        reviewStatus: "draft",
      }).success,
    ).toBe(true);
  });

  for (const [name, { accept, reject }] of Object.entries(cases)) {
    test(`${name}: accepts a valid operation and refuses an invalid one`, () => {
      expect(EditOperationSchema.parse(accept)).toEqual(accept);
      expect(EditOperationSchema.safeParse(reject).success).toBe(false);
    });
  }

  describe("the schema operations (ADR-0022 update 2026-11-29)", () => {
    const schemaValues: Readonly<Record<SchemaField, unknown>> = {
      database: "ERPDB",
      landing: { database: "BIDW", schema: "raw_erp" },
      dialect: "postgres",
      caveats: ["Nächtlich geladen."],
    };
    const tableValues: Readonly<Record<TableField, unknown>> = {
      holds: ["data:kunde", "data:kunde.kontakt", "legalEntity"],
      loadsFrom: ["schema:erp_dbo.rechnungskopf", "schema:erp_dbo.rechnungsposition"],
      dbt: "dim_kunde",
      kind: "date",
      caveats: ["Gutschriften sind negativ."],
    };
    const columnValues: Readonly<Record<ColumnField, unknown>> = {
      key: true,
      datatype: "DECIMAL(15,2)",
      maps: ["field:rechnung.kunde", "field:kunde.branche"],
      references: "schema:erp_report.dim_kunde.kunde_key",
      surrogate: false,
      history: "current",
      caveats: ["In der Belegwährung."],
    };
    const parse = (op: string, target: Record<string, string>, fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ op, ...target, ...fields }).success;
    const schema = (fields: Record<string, unknown>) =>
      parse("setSchemaField", { schema: "schema:erp_dbo" }, fields);
    const table = (fields: Record<string, unknown>) =>
      parse("setTableField", { table: "schema:erp_dbo.rechnungskopf" }, fields);
    const column = (fields: Record<string, unknown>) =>
      parse("setColumnField", { column: "schema:erp_dbo.rechnungskopf.nummer" }, fields);

    test("every listed field is accepted alone, two fields or none are refused", () => {
      expect(Object.keys(schemaValues)).toEqual([...SCHEMA_FIELDS]);
      expect(Object.keys(tableValues)).toEqual([...TABLE_FIELDS]);
      expect(Object.keys(columnValues)).toEqual([...COLUMN_FIELDS]);
      for (const [check, values] of [
        [schema, schemaValues],
        [table, tableValues],
        [column, columnValues],
      ] as const) {
        for (const [field, value] of Object.entries(values)) {
          expect(check({ [field]: value }), field).toBe(true);
        }
        expect(check({})).toBe(false);
      }
      expect(schema({ database: "ERPDB", dialect: "tsql" })).toBe(false);
      expect(table({ dbt: "x", kind: "date" })).toBe(false);
      expect(column({ key: true, datatype: "INT" })).toBe(false);
      // Fields outside the closed lists.
      expect(schema({ system: "element:erp" })).toBe(false);
      expect(table({ name: "KOPF" })).toBe(false);
      expect(column({ name: "NR" })).toBe(false);
    });

    test("null clears a scalar field, the empty list a list field, false a flag", () => {
      for (const field of ["database", "landing", "dialect"]) {
        expect(schema({ [field]: null }), field).toBe(true);
      }
      expect(schema({ caveats: [] })).toBe(true);
      expect(schema({ caveats: null })).toBe(false);
      for (const field of ["dbt", "kind"]) expect(table({ [field]: null }), field).toBe(true);
      for (const field of ["holds", "loadsFrom", "caveats"]) {
        expect(table({ [field]: [] }), field).toBe(true);
        expect(table({ [field]: null }), field).toBe(false);
      }
      for (const field of ["datatype", "maps", "references", "history"]) {
        expect(column({ [field]: null }), field).toBe(true);
      }
      expect(column({ key: false })).toBe(true);
      expect(column({ surrogate: null })).toBe(false);
      expect(column({ caveats: [] })).toBe(true);
    });

    test("keys of the schema namespace by depth: schema, table, column", () => {
      expect(schema({ database: "X" })).toBe(true);
      expect(parse("setSchemaField", { schema: "schema:erp_dbo.kopf" }, { database: "X" })).toBe(
        false,
      );
      expect(parse("setTableField", { table: "schema:erp_dbo" }, { dbt: "x" })).toBe(false);
      expect(parse("setTableField", { table: "element:erp.db" }, { dbt: "x" })).toBe(false);
      expect(parse("setColumnField", { column: "schema:erp_dbo.kopf" }, { key: true })).toBe(false);
      // `loadsFrom` names tables, `references` a column, `holds` data or an org dimension.
      expect(table({ loadsFrom: ["schema:erp_dbo"] })).toBe(false);
      expect(table({ loadsFrom: ["schema:erp_dbo.kopf.nr"] })).toBe(false);
      expect(column({ references: "schema:erp_dbo.kopf" })).toBe(false);
      expect(table({ holds: ["element:erp"] })).toBe(false);
      expect(table({ holds: ["company"] })).toBe(false);
      expect(table({ holds: ["site", "site"] })).toBe(false);
      expect(column({ maps: [] })).toBe(false);
      expect(column({ maps: ["data:rechnung"] })).toBe(false);
      expect(column({ history: "valid" })).toBe(false);
    });

    test("addSchema needs a name and a system; physical names are one-line display names", () => {
      const add = (fields: Record<string, unknown>) =>
        EditOperationSchema.safeParse({ op: "addSchema", ...fields }).success;
      expect(add({ name: "dbo", system: "element:erp.db" })).toBe(true);
      expect(add({ name: "dbo" })).toBe(false);
      expect(add({ system: "element:erp" })).toBe(false);
      expect(add({ name: "dbo", system: "data:kunde" })).toBe(false);
      expect(add({ name: "db\no", system: "element:erp" })).toBe(false);
      expect(add({ name: "dbo", system: "element:erp", id: "system" })).toBe(false);
      expect(add({ name: "dbo", system: "element:erp", landing: { database: "BIDW" } })).toBe(
        false,
      );
      // Physical names keep their spelling, spaces and punctuation included.
      expect(add({ name: "Sales Data 2026", system: "element:erp" })).toBe(true);
    });

    test("addTable carries its columns, each with the fields of setColumnField", () => {
      const add = (columns: unknown) =>
        EditOperationSchema.safeParse({
          op: "addTable",
          schema: "schema:erp_dbo",
          name: "KOPF",
          columns,
        }).success;
      expect(add([{ name: "NR", ...columnValues, references: undefined }])).toBe(true);
      expect(
        add([
          { name: "NR", id: "nr" },
          { name: "NR", id: "nr_2" },
        ]),
      ).toBe(true);
      expect(
        add([
          { name: "A", id: "nr" },
          { name: "B", id: "nr" },
        ]),
      ).toBe(false);
      expect(add([{ name: "NR", caveats: null }])).toBe(false);
      expect(add([{ id: "nr" }])).toBe(false);
      expect(add([{ name: "NR", surprise: true }])).toBe(false);
      expect(add([])).toBe(true);
    });

    test("the interview's schema carries the schema operations, its tools filter them out", () => {
      // `InterviewOperationSchema` is the shared vocabulary plus the fallback; the interview's
      // draft tools leave out every catalog operation (packages/mcp), these six with them.
      for (const operation of [
        { op: "addSchema", name: "dbo", system: "element:erp" },
        { op: "setColumnField", column: "schema:erp_dbo.kopf.nr", key: true },
      ]) {
        expect(InterviewOperationSchema.safeParse(operation).success).toBe(true);
      }
    });
  });

  test("refuses unknown operations and unknown fields", () => {
    expect(
      EditOperationSchema.safeParse({ op: "writeDepartmentText", path: "x", mode: "create" })
        .success,
    ).toBe(false);
    expect(
      EditOperationSchema.safeParse({ op: "removeStep", process: "process:o2c", step: "a", x: 1 })
        .success,
    ).toBe(false);
  });

  test("limits texts and refuses blank or control characters", () => {
    const department = "org:vertrieb";
    const ensure = (name: string) =>
      EditOperationSchema.safeParse({ op: "ensureDepartment", department, name }).success;
    expect(ensure("V".repeat(EDIT_LIMITS.name))).toBe(true);
    expect(ensure("V".repeat(EDIT_LIMITS.name + 1))).toBe(false);
    expect(ensure("")).toBe(false);
    expect(ensure("   ")).toBe(false);
    expect(ensure("Vertrieb\nInnendienst")).toBe(false);
    // Half of a surrogate pair is no text a file can hold; a whole pair (an emoji) is.
    expect(ensure("A\ud800B")).toBe(false);
    expect(ensure("A\u{1F600}B")).toBe(true);
    const describe = (description: string) =>
      EditOperationSchema.safeParse({ op: "setDescription", element: department, description })
        .success;
    expect(describe("Zeile 1\nZeile 2")).toBe(true);
    expect(describe("x".repeat(EDIT_LIMITS.description + 1))).toBe(false);
    expect(describe("Zeile 1\r\nZeile 2")).toBe(false);
    expect(describe("bell\u0007")).toBe(false);
    expect(describe("Zeile 1\nZeile \udc00")).toBe(false);
  });

  test("checks ids, list sizes and that a map stays in its namespace", () => {
    const role = { op: "addRole", department: "org:vertrieb", name: "Innendienst" };
    expect(EditOperationSchema.safeParse({ ...role, id: "innendienst_2" }).success).toBe(true);
    expect(EditOperationSchema.safeParse({ ...role, id: "2nd" }).success).toBe(false);
    expect(EditOperationSchema.safeParse({ ...role, id: "innen-dienst" }).success).toBe(false);
    expect(EditOperationSchema.safeParse({ ...role, count: 1.5 }).success).toBe(false);
    const reads = Array.from({ length: EDIT_LIMITS.list + 1 }, (_, i) => `data:d${i}`);
    const link = { op: "linkStep", process: "process:o2c", step: "Task_A" };
    expect(EditOperationSchema.safeParse({ ...link, reads: reads.slice(1) }).success).toBe(true);
    expect(EditOperationSchema.safeParse({ ...link, reads }).success).toBe(false);
    const local = "interface:einkauf.erp_bewertung";
    expect(
      EditOperationSchema.safeParse({ op: "mapLocal", local, target: "interface:erp_qms" }).success,
    ).toBe(true);
    expect(EditOperationSchema.safeParse({ op: "mapLocal", local, target: local }).success).toBe(
      false,
    );
  });

  test("setMaintainedBy: a data key of any depth, a department and a boolean (ADR-0026)", () => {
    const maintained = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({
        op: "setMaintainedBy",
        group: "data:kunde.kontakt",
        department: "org:vertrieb",
        maintains: false,
        ...fields,
      }).success;
    expect(maintained({})).toBe(true);
    // An implicit group is the object's key; a local object's group is deeper.
    expect(maintained({ group: "data:arbeitsplan" })).toBe(true);
    expect(maintained({ group: "data:vertrieb.preisliste.konditionen" })).toBe(true);
    expect(maintained({ department: "org:vertrieb.innendienst" })).toBe(false);
    expect(maintained({ department: "role:vertrieb.innendienst" })).toBe(false);
    expect(maintained({ maintains: "true" })).toBe(false);
    expect(maintained({ maintains: undefined })).toBe(false);
  });

  test("addLocalSystem.external is an optional boolean", () => {
    const portal = {
      op: "addLocalSystem",
      department: "org:vertrieb",
      name: "Händlerportal",
      category: "other",
      external: true,
    };
    expect(EditOperationSchema.parse(portal)).toEqual(portal);
    expect(EditOperationSchema.safeParse({ ...portal, external: "true" }).success).toBe(false);
    expect(EditOperationSchema.safeParse({ ...portal, external: null }).success).toBe(false);
  });

  test("addLocalSystem.category describes the known values and stays an open set", () => {
    expect(SYSTEM_CATEGORY_DESCRIPTION).toContain(
      `Known values: ${KNOWN_SYSTEM_CATEGORIES.join(", ")}.`,
    );
    expect(SYSTEM_CATEGORY_DESCRIPTION).toMatch(
      /Tabellenkalkulation → spreadsheet.*Datenbank → database.*another identifier only when no known value fits/,
    );
    // The JSON Schema of each operation union carries it once, on addLocalSystem.category.
    for (const schema of [EditOperationSchema, InterviewOperationSchema]) {
      const json = JSON.stringify(toJSONSchema(schema, { io: "input", unrepresentable: "any" }));
      expect(json.split(JSON.stringify(SYSTEM_CATEGORY_DESCRIPTION)).length - 1).toBe(1);
    }
    // Open set: an identifier outside the known values is still accepted.
    const tool = {
      op: "addLocalSystem",
      department: "org:produktion",
      name: "Rüstzeit-Tabelle",
      category: "tabellenkalkulation",
    };
    expect(EditOperationSchema.parse(tool)).toEqual(tool);
  });

  test("addSystem (ADR-0032): keys, ISA-95 levels, texts and lists per EDIT_LIMITS", () => {
    const system = { op: "addSystem", name: "MES" };
    const accepts = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ ...system, ...fields }).success;
    expect(EditOperationSchema.parse(system)).toEqual(system);
    for (const level of [0, 1, 2, 3, 4]) expect(accepts({ level }), `level ${level}`).toBe(true);
    for (const level of [-1, 5, 2.5, "3", null]) {
      expect(accepts({ level }), `level ${String(level)}`).toBe(false);
    }
    // A department owns it; sites are org keys of depth one (the planner checks they are sites).
    expect(accepts({ owner: "org:it" })).toBe(true);
    expect(accepts({ owner: "role:it.admin" })).toBe(false);
    expect(accepts({ owner: "org:it.betrieb" })).toBe(false);
    expect(accepts({ sites: ["org:werk_a"] })).toBe(true);
    expect(accepts({ sites: ["element:werk_a"] })).toBe(false);
    expect(accepts({ sites: ["org:werk_a", "org:werk_a"] })).toBe(false);
    // Ids, categories: DSL identifiers, no reserved words; the category keeps `manual`.
    expect(accepts({ id: "mes_2" })).toBe(true);
    expect(accepts({ id: "system" })).toBe(false);
    expect(accepts({ id: "mes-2" })).toBe(false);
    expect(accepts({ category: "manual" })).toBe(true);
    for (const word of ["count", "site", "legalEntity"]) {
      expect(accepts({ category: word })).toBe(true);
    }
    expect(accepts({ category: "interface" })).toBe(false);
    // One-line texts within their limits; a description may break lines.
    expect(accepts({ vendor: "V".repeat(EDIT_LIMITS.text) })).toBe(true);
    expect(accepts({ vendor: "V".repeat(EDIT_LIMITS.text + 1) })).toBe(false);
    expect(accepts({ vendor: "Beispiel\nAG" })).toBe(false);
    expect(accepts({ url: `https://x.example/${"a".repeat(EDIT_LIMITS.url - 18)}` })).toBe(true);
    expect(accepts({ url: `https://x.example/${"a".repeat(EDIT_LIMITS.url)}` })).toBe(false);
    expect(accepts({ url: "  " })).toBe(false);
    expect(accepts({ tags: ["a", "b"] })).toBe(true);
    expect(accepts({ tags: ["a", "a"] })).toBe(false);
    expect(accepts({ tags: [""] })).toBe(false);
    expect(accepts({ tags: ["T".repeat(EDIT_LIMITS.text + 1)] })).toBe(false);
    expect(accepts({ tags: Array.from({ length: EDIT_LIMITS.list + 1 }, (_, i) => `t${i}`) })).toBe(
      false,
    );
    expect(accepts({ description: "x".repeat(EDIT_LIMITS.description + 1) })).toBe(false);
    expect(accepts({ external: "true" })).toBe(false);
    expect(accepts({ name: "" })).toBe(false);
    expect(accepts({ department: "org:it" })).toBe(false);
    expect(EditOperationSchema.safeParse({ op: "addSystem" }).success).toBe(false);
  });

  test("addSystem and addInterface take an optional catalog file, as promoteLocal", () => {
    const operations = [
      { op: "addSystem", name: "MES" },
      { op: "addInterface", name: "Aufträge", source: "element:erp", target: "element:mes" },
    ];
    for (const operation of operations) {
      const accepts = (file: unknown) =>
        EditOperationSchema.safeParse({ ...operation, file }).success;
      expect(accepts("catalog/systems.c4v"), operation.op).toBe(true);
      expect(accepts("catalog/werk-a/systeme.c4v"), operation.op).toBe(true);
      for (const file of [
        "departments/it/it.c4v",
        "catalog/systems.bpmn",
        "catalog/anleitung.md",
        "catalog/../systems.c4v",
        "/catalog/systems.c4v",
        "",
        null,
      ]) {
        expect(accepts(file), `${operation.op} ${String(file)}`).toBe(false);
      }
    }
  });

  test("addInterface (ADR-0032): endpoints, middleware, data and owner keys", () => {
    const flow = {
      op: "addInterface",
      name: "Fertigungsaufträge",
      source: "element:erp",
      target: "element:mes",
    };
    const accepts = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ ...flow, ...fields }).success;
    expect(EditOperationSchema.parse(flow)).toEqual(flow);
    expect(accepts({ source: "element:erp.pps", target: "element:kunde" })).toBe(true);
    expect(accepts({ source: "data:material" })).toBe(false);
    expect(accepts({ target: undefined })).toBe(false);
    expect(accepts({ middleware: "element:edi" })).toBe(true);
    expect(accepts({ middleware: "interface:edi" })).toBe(false);
    expect(accepts({ carries: ["data:material", "data:material.dispo"] })).toBe(true);
    expect(accepts({ carries: ["data:material", "data:material"] })).toBe(false);
    expect(accepts({ carries: ["element:erp"] })).toBe(false);
    expect(accepts({ owner: "org:it" })).toBe(true);
    expect(accepts({ owner: "element:it" })).toBe(false);
    expect(accepts({ trigger: { kind: "schedule", schedule: "nächtlich" } })).toBe(true);
    expect(accepts({ trigger: { kind: "schedule" } })).toBe(false);
    expect(accepts({ protocol: "manual", format: "xlsx" })).toBe(true);
    expect(accepts({ protocol: "carries" })).toBe(false);
    expect(accepts({ bidirectional: 1 })).toBe(false);
    expect(accepts({ department: "org:it" })).toBe(false);
  });

  test("addMasterData (ADR-0032): an id, a one-line business key and a department owner", () => {
    const object = { op: "addMasterData", name: "Materialstamm" };
    const accepts = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ ...object, ...fields }).success;
    expect(EditOperationSchema.parse(object)).toEqual(object);
    expect(accepts({ id: "material" })).toBe(true);
    expect(accepts({ id: "masterData" })).toBe(false);
    expect(accepts({ id: "material-2" })).toBe(false);
    expect(accepts({ key: "Materialnummer + Alternative" })).toBe(true);
    expect(accepts({ key: "K".repeat(EDIT_LIMITS.text + 1) })).toBe(false);
    expect(accepts({ key: "Material\nnummer" })).toBe(false);
    expect(accepts({ key: " " })).toBe(false);
    expect(accepts({ owner: "org:produktion" })).toBe(true);
    expect(accepts({ owner: "org:produktion.leitung" })).toBe(false);
    expect(accepts({ owner: "element:produktion" })).toBe(false);
    expect(accepts({ name: "" })).toBe(false);
    // The groups are their own operations; a description is `setDescription`'s.
    expect(accepts({ leading: "element:erp" })).toBe(false);
    expect(accepts({ description: "Teile" })).toBe(false);
  });

  test("addMasterDataGroup (ADR-0032): the object, one leading system and unique lists", () => {
    const group = { op: "addMasterDataGroup", object: "data:material", leading: "element:erp" };
    const accepts = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ ...group, ...fields }).success;
    // Without a name: the object's implicit group.
    expect(EditOperationSchema.parse(group)).toEqual(group);
    expect(accepts({ name: "Dispositionsdaten" })).toBe(true);
    expect(accepts({ name: "Dispositionsdaten", id: "dispo" })).toBe(true);
    // An id names a group, so it needs the name the group block carries.
    expect(accepts({ id: "dispo" })).toBe(false);
    expect(accepts({ name: "Dispo", id: "group" })).toBe(false);
    // The object is a top-level data key; groups and other namespaces are refused.
    expect(accepts({ object: "data:material.dispo" })).toBe(false);
    expect(accepts({ object: "element:material" })).toBe(false);
    expect(accepts({ object: undefined })).toBe(false);
    // Exactly one leading system or module: one element key, never a list.
    expect(accepts({ leading: "element:erp.pps" })).toBe(true);
    expect(accepts({ leading: ["element:erp"] })).toBe(false);
    expect(accepts({ leading: "data:erp" })).toBe(false);
    expect(accepts({ leading: undefined })).toBe(false);
    expect(accepts({ maintainedBy: ["org:produktion", "org:einkauf"] })).toBe(true);
    expect(accepts({ maintainedBy: ["org:produktion", "org:produktion"] })).toBe(false);
    expect(accepts({ maintainedBy: ["role:produktion.dispo"] })).toBe(false);
    expect(accepts({ consumers: ["element:mes", "element:wms.lager"] })).toBe(true);
    expect(accepts({ consumers: ["element:mes", "element:mes"] })).toBe(false);
    expect(accepts({ consumers: ["org:mes"] })).toBe(false);
    expect(accepts({ attributes: ["Benennung", "Werkstoff"] })).toBe(true);
    expect(accepts({ attributes: ["Benennung", "Benennung"] })).toBe(false);
    expect(accepts({ attributes: [""] })).toBe(false);
    expect(accepts({ attributes: ["A".repeat(EDIT_LIMITS.text + 1)] })).toBe(false);
    expect(accepts({ group: "data:material.dispo" })).toBe(false);
  });

  describe("setElementField (ADR-0032): one field of the kind's closed list", () => {
    const accepts = (operation: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ op: "setElementField", ...operation }).success;
    // One valid value per field, whichever kinds list it.
    const values: Readonly<Record<ElementField, unknown>> = {
      name: "SAP S/4HANA",
      category: "erp",
      vendor: "SAP",
      owner: "org:it",
      level: 4,
      sites: ["org:werk_a"],
      external: true,
      url: "https://erp.example",
      tags: ["kritisch", "cloud"],
      description: "Zeile 1\nZeile 2",
      protocol: "rest",
      format: "json",
      trigger: { kind: "schedule", schedule: "alle 15 Minuten" },
      middleware: "element:edi",
      carries: ["data:auftrag", "data:material.dispo"],
      key: "Materialnummer",
      consumers: ["element:mes", "element:erp.pps"],
      attributes: ["Benennung", "Losgröße"],
      type: "amount",
      keyField: true,
      unit: "EUR",
      unitField: "field:rechnung.waehrung",
      values: [{ code: "MB", label: "Maschinenbau" }, { code: "SO" }],
      references: "data:kunde",
      aliases: ["Debitorennummer"],
      caveats: ["Bei Sammelrechnungen das Datum der letzten Lieferung."],
    };
    const targets: Readonly<Record<ElementFieldKind, string>> = {
      system: "element:erp",
      interface: "interface:auftrag",
      masterData: "data:material",
      attributeGroup: "data:material.dispo",
      capability: "capability:vertrieb",
      field: "field:kunde.nummer",
    };

    test("each listed field is accepted on its kind and refused on every other kind", () => {
      for (const [kind, element] of Object.entries(targets) as [ElementFieldKind, string][]) {
        const fields: readonly string[] = ELEMENT_FIELDS[kind];
        for (const field of ELEMENT_FIELD_NAMES) {
          const operation = { element, [field]: values[field] };
          expect(accepts(operation), `${kind} ${field}`).toBe(fields.includes(field));
        }
      }
      // The refusal names the field and the kind's list.
      const refused = EditOperationSchema.safeParse({
        op: "setElementField",
        element: "data:material.dispo",
        key: "Materialnummer",
      });
      expect(refused.error?.issues).toEqual([
        expect.objectContaining({
          path: ["key"],
          message:
            "key is no field of data:material.dispo (attributeGroup); its fields are name, consumers, attributes",
        }),
      ]);
    });

    test("exactly one field; leading, maintainedBy and ids are none", () => {
      expect(accepts({ element: "element:erp" })).toBe(false);
      expect(accepts({ element: "element:erp", vendor: "SAP", url: "https://erp.example" })).toBe(
        false,
      );
      // ADR-0005: the import never changes a leader; maintainedBy is setMaintainedBy's.
      expect(accepts({ element: "data:material", leading: "element:erp" })).toBe(false);
      expect(accepts({ element: "data:material", maintainedBy: ["org:it"] })).toBe(false);
      expect(accepts({ element: "element:erp", supports: ["capability:vertrieb"] })).toBe(false);
      // Invariant 3: an id is never set.
      expect(accepts({ element: "element:erp", id: "erp_neu" })).toBe(false);
    });

    test("the element is a catalog system, interface, Stammdaten object, group or capability", () => {
      expect(accepts({ element: "element:erp.pps", name: "PPS" })).toBe(false);
      expect(accepts({ element: "interface:vertrieb.mail", name: "Mail" })).toBe(false);
      expect(accepts({ element: "data:vertrieb.liste.gruppe", name: "Gruppe" })).toBe(false);
      expect(accepts({ element: "org:it", name: "IT" })).toBe(false);
      // A capability takes its name only; a nested key is no capability key.
      expect(accepts({ element: "capability:vertrieb", name: "Vertrieb" })).toBe(true);
      expect(accepts({ element: "capability:vertrieb", description: "x" })).toBe(false);
      expect(accepts({ element: "capability:vertrieb.angebot", name: "Angebot" })).toBe(false);
    });

    test("values follow the add operations' rules; list items each once", () => {
      const erp = { element: "element:erp" };
      expect(accepts({ ...erp, name: "" })).toBe(false);
      expect(accepts({ ...erp, name: "E\nRP" })).toBe(false);
      expect(accepts({ ...erp, name: "N".repeat(EDIT_LIMITS.name + 1) })).toBe(false);
      expect(accepts({ ...erp, category: "Tabellen-Kalkulation" })).toBe(false);
      expect(accepts({ ...erp, owner: "org:it.leitung" })).toBe(false);
      expect(accepts({ ...erp, level: 5 })).toBe(false);
      expect(accepts({ ...erp, sites: ["org:werk_a", "org:werk_a"] })).toBe(false);
      expect(accepts({ ...erp, external: false })).toBe(true);
      expect(accepts({ ...erp, external: "ja" })).toBe(false);
      expect(accepts({ ...erp, url: "U".repeat(EDIT_LIMITS.url + 1) })).toBe(false);
      expect(accepts({ ...erp, tags: ["a", "a"] })).toBe(false);
      expect(accepts({ ...erp, description: " " })).toBe(false);
      const auftrag = { element: "interface:auftrag" };
      expect(accepts({ ...auftrag, protocol: "manual" })).toBe(true);
      expect(accepts({ ...auftrag, format: "system" })).toBe(false);
      expect(accepts({ ...auftrag, trigger: { kind: "event" } })).toBe(true);
      expect(accepts({ ...auftrag, trigger: { kind: "schedule" } })).toBe(false);
      expect(accepts({ ...auftrag, middleware: "data:edi" })).toBe(false);
      expect(accepts({ ...auftrag, carries: ["element:erp"] })).toBe(false);
      const material = { element: "data:material" };
      expect(accepts({ ...material, key: "Material\nnummer" })).toBe(false);
      expect(accepts({ ...material, consumers: ["element:mes", "element:mes"] })).toBe(false);
      expect(accepts({ ...material, consumers: ["org:it"] })).toBe(false);
      // One-line attribute texts, each once.
      expect(accepts({ ...material, attributes: ["Benennung", "Gewicht"] })).toBe(true);
      expect(accepts({ ...material, attributes: ["Benennung", "Benennung"] })).toBe(false);
      expect(accepts({ ...material, attributes: ["Bene\nnung"] })).toBe(false);
      // A field's statements; a local object's field is a field key too.
      const nummer = { element: "field:kunde.nummer" };
      expect(accepts({ element: "field:einkauf.bewertung.note", description: "Note" })).toBe(true);
      expect(accepts({ element: "field:kunde", description: "x" })).toBe(false);
      expect(accepts({ ...nummer, type: "currency" })).toBe(false);
      expect(accepts({ ...nummer, type: "legalEntity" })).toBe(true);
      expect(accepts({ ...nummer, keyField: false })).toBe(true);
      expect(accepts({ ...nummer, unitField: "data:rechnung" })).toBe(false);
      expect(accepts({ ...nummer, references: "field:kunde.nummer" })).toBe(false);
      expect(accepts({ ...nummer, values: [{ code: "MB" }, { code: "MB", label: "x" }] })).toBe(
        false,
      );
      expect(accepts({ ...nummer, values: [{ code: "MB", label: "" }] })).toBe(false);
      expect(accepts({ ...nummer, values: [{ code: "MB", extra: 1 }] })).toBe(false);
      expect(accepts({ ...nummer, aliases: ["A", "A"] })).toBe(false);
    });

    test("null clears a scalar field, the empty list a list field; name and external take no null", () => {
      const cleared: Readonly<Record<ElementField, unknown>> = {
        name: null,
        category: null,
        vendor: null,
        owner: null,
        level: null,
        sites: [],
        external: null,
        url: null,
        tags: [],
        description: null,
        protocol: null,
        format: null,
        trigger: null,
        middleware: null,
        carries: [],
        key: null,
        consumers: [],
        attributes: [],
        type: null,
        keyField: null,
        unit: null,
        unitField: null,
        values: [],
        references: null,
        aliases: [],
        caveats: [],
      };
      for (const [kind, element] of Object.entries(targets) as [ElementFieldKind, string][]) {
        const fields: readonly string[] = ELEMENT_FIELDS[kind];
        for (const field of ELEMENT_FIELD_NAMES) {
          const operation = { element, [field]: cleared[field] };
          const clearable = field !== "name" && field !== "external" && field !== "keyField";
          expect(accepts(operation), `${kind} ${field}`).toBe(clearable && fields.includes(field));
        }
      }
      // A list clears with the empty list, not with null.
      expect(accepts({ element: "element:erp", sites: null })).toBe(false);
      expect(accepts({ element: "element:erp", tags: null })).toBe(false);
      // null is the one field: with another one it is two.
      expect(accepts({ element: "element:erp", vendor: null, url: "https://erp.example" })).toBe(
        false,
      );
    });
  });

  describe("setMeasureField and setReportField: one field of the closed list", () => {
    const measureValues: Readonly<Record<MeasureField, unknown>> = {
      description: "Zeile 1\nZeile 2",
      unit: "EUR",
      direction: "down",
      target: "≤ 30 Tage",
      aliases: ["Umsatz"],
      caveats: ["Gutschriften zählen negativ."],
      questions: ["Wie lang ist die DSO?"],
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      time: ["field:rechnung.datum"],
      overTime: "last",
      by: [["field:rechnung.kunde", "field:kunde.branche"], ["field:rechnungsposition.material"]],
      where: [{ path: ["field:rechnung.art"], operator: "notIn", values: ["IC", "GU"] }],
      formula: {
        operands: [
          { measure: "measure:offene_posten" },
          { measure: "measure:umsatz" },
          { number: "90" },
        ],
        operators: ["/", "*"],
      },
    };
    const reportValues: Readonly<Record<ReportField, unknown>> = {
      system: "element:bi",
      measures: ["measure:dso"],
      recipients: ["org:geschaeftsfuehrung", "role:controlling.controller"],
      schedule: "wöchentlich",
      description: "Text",
      aliases: ["Report"],
    };
    const measure = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ op: "setMeasureField", measure: "measure:dso", ...fields })
        .success;
    const report = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({
        op: "setReportField",
        report: "report:monatsbericht",
        ...fields,
      }).success;

    test("every listed field is accepted alone, two fields or none are refused", () => {
      expect(Object.keys(measureValues)).toEqual([...MEASURE_FIELDS]);
      expect(Object.keys(reportValues)).toEqual([...REPORT_FIELDS]);
      for (const [field, value] of Object.entries(measureValues)) {
        expect(measure({ [field]: value }), field).toBe(true);
      }
      for (const [field, value] of Object.entries(reportValues)) {
        expect(report({ [field]: value }), field).toBe(true);
      }
      expect(measure({})).toBe(false);
      expect(report({})).toBe(false);
      expect(measure({ unit: "EUR", direction: "up" })).toBe(false);
      expect(report({ system: "element:bi", schedule: "monatlich" })).toBe(false);
      // `name` is no field of this list; the data links joined it.
      expect(measure({ name: "DSO" })).toBe(false);
      expect(measure({ from: "field:rechnung.wert", aggregation: "sum" })).toBe(false);
      expect(report({ trigger: { kind: "ondemand" } })).toBe(false);
    });

    test("null clears a scalar field, the empty list a list field", () => {
      for (const field of ["description", "unit", "direction", "target"]) {
        expect(measure({ [field]: null }), field).toBe(true);
      }
      for (const field of ["aliases", "caveats", "questions"]) {
        expect(measure({ [field]: [] }), field).toBe(true);
        expect(measure({ [field]: null }), field).toBe(false);
      }
      for (const field of ["system", "schedule", "description"]) {
        expect(report({ [field]: null }), field).toBe(true);
      }
      for (const field of ["measures", "recipients", "aliases"]) {
        expect(report({ [field]: [] }), field).toBe(true);
        expect(report({ [field]: null }), field).toBe(false);
      }
    });

    test("keys, values and list items follow the add operations' rules", () => {
      expect(measure({ direction: "sideways" })).toBe(false);
      expect(measure({ unit: "EUR\nUSD" })).toBe(false);
      expect(measure({ aliases: ["Umsatz", "Umsatz"] })).toBe(false);
      expect(
        EditOperationSchema.safeParse({ op: "setMeasureField", measure: "measure:a.b", unit: "x" })
          .success,
      ).toBe(false);
      expect(report({ system: "data:kunde" })).toBe(false);
      expect(report({ measures: ["measure:dso", "measure:dso"] })).toBe(false);
      expect(report({ recipients: ["capability:vertrieb"] })).toBe(false);
      expect(
        EditOperationSchema.safeParse({
          op: "addMeasure",
          department: "org:controlling.x",
          name: "DSO",
        }).success,
      ).toBe(false);
      expect(
        EditOperationSchema.safeParse({
          op: "addReport",
          department: "org:controlling",
          name: "Bericht",
          id: "report",
        }).success,
      ).toBe(true);
    });

    test("the data links: keys, closed values, paths and a formula", () => {
      for (const from of [
        "field:rechnung.wert",
        "field:vertrieb.liste.wert",
        "data:rechnung",
        "data:vertrieb.liste",
      ]) {
        expect(measure({ from }), from).toBe(true);
      }
      for (const from of ["element:erp", "field:wert", "measure:dso"]) {
        expect(measure({ from }), from).toBe(false);
      }
      expect(measure({ aggregation: "median" })).toBe(false);
      expect(measure({ overTime: "max" })).toBe(false);
      for (const field of ["from", "aggregation", "time", "overTime", "formula"]) {
        expect(measure({ [field]: null }), field).toBe(true);
      }
      for (const field of ["by", "where"]) {
        expect(measure({ [field]: [] }), field).toBe(true);
        expect(measure({ [field]: null }), field).toBe(false);
      }
      // A path is one or more field keys; each path and each filter once; a filter has values.
      expect(measure({ time: [] })).toBe(false);
      expect(measure({ time: ["data:rechnung"] })).toBe(false);
      expect(measure({ by: [["field:rechnung.kunde"], ["field:rechnung.kunde"]] })).toBe(false);
      const filter = { path: ["field:rechnung.art"], operator: "notIn", values: ["IC"] };
      expect(measure({ where: [filter, filter] })).toBe(false);
      expect(measure({ where: [{ ...filter, values: [] }] })).toBe(false);
      expect(measure({ where: [{ ...filter, values: ["IC", "IC"] }] })).toBe(false);
      expect(measure({ where: [{ ...filter, operator: "not in" }] })).toBe(false);
      // A formula is data, never text; malformed and too deep ones are refused.
      expect(measure({ formula: "umsatz / 2" })).toBe(false);
      expect(measure({ formula: { operands: [{ measure: "measure:dso" }], operators: [] } })).toBe(
        false,
      );
      let deep: unknown = { measure: "measure:dso" };
      for (let level = 0; level < 40; level++) {
        deep = { operands: [deep, { number: "1" }], operators: ["+"] };
      }
      expect(measure({ formula: deep })).toBe(false);
    });

    test("the interview's form takes the business statements only (ADR-0017)", () => {
      const interview = (fields: Record<string, unknown>) =>
        InterviewSetMeasureFieldSchema.safeParse({
          op: "setMeasureField",
          measure: "measure:dso",
          ...fields,
        }).success;
      for (const [field, value] of Object.entries(measureValues)) {
        const dataLink = (MEASURE_DATA_LINK_FIELDS as readonly string[]).includes(field);
        expect(interview({ [field]: value }), field).toBe(!dataLink);
        // Every value it accepts is a setMeasureField of the shared vocabulary.
        if (!dataLink) expect(measure({ [field]: value }), field).toBe(true);
      }
      expect(interview({})).toBe(false);
      expect(interview({ unit: "EUR", from: "field:rechnung.wert" })).toBe(false);
    });
  });

  test("linkStep's `calls` (#488): a process key, `null` or absent; never in the interview's form", () => {
    const link = { op: "linkStep", process: "process:o2c", step: "pruefen" };
    // Leaving the field out stays valid and adds nothing: clients that do not know it keep working.
    expect(EditOperationSchema.parse(link)).toEqual(link);
    expect(InterviewLinkStepSchema.parse(link)).toEqual(link);
    for (const calls of ["process:ware_pruefen", null]) {
      expect(EditOperationSchema.parse({ ...link, calls })).toEqual({ ...link, calls });
      expect(InterviewLinkStepSchema.safeParse({ ...link, calls }).success, `${calls}`).toBe(false);
    }
    for (const calls of ["", "ware_pruefen", "element:erp", "process:a.b", ["process:a"], 1]) {
      expect(EditOperationSchema.safeParse({ ...link, calls }).success, `${calls}`).toBe(false);
    }
    // The interview's form has every other field, in the same order.
    const operation = EditOperationSchema.options.find(
      (option) => option.unwrap().shape.op.value === "linkStep",
    );
    expect([...Object.keys(InterviewLinkStepSchema.unwrap().shape), "calls"]).toEqual(
      Object.keys(operation?.unwrap().shape ?? {}),
    );
  });

  test("setProperty (ADR-0032): a declaration, a one-line key and value or null", () => {
    const property = { op: "setProperty", element: "element:erp", key: "lifecycle", value: "x" };
    const accepts = (fields: Record<string, unknown>) =>
      EditOperationSchema.safeParse({ ...property, ...fields }).success;
    expect(EditOperationSchema.parse(property)).toEqual(property);
    for (const element of [
      "interface:auftrag",
      "data:material",
      "data:material.dispo",
      // Modules (or a local system, which the planner refuses), capabilities, the org
      // structure.
      "element:erp.pps",
      "capability:vertrieb",
      "org:werk_a",
      // A field of a catalog object or of a department's local object (ADR-0040).
      "field:kunde.nummer",
      "field:vertrieb.kunde.nummer",
    ]) {
      expect(accepts({ element }), element).toBe(true);
    }
    for (const element of [
      "element:erp.app.api",
      "interface:vertrieb.mail",
      "data:a.b.c",
      "capability:a.b",
      "org:it.leitung",
      "role:it.admin",
      "process:o2c.a",
      "field:kunde",
      "field:a.b.c.d",
    ]) {
      expect(accepts({ element }), element).toBe(false);
    }
    expect(accepts({ key: "contract end" })).toBe(true);
    expect(accepts({ key: "" })).toBe(false);
    expect(accepts({ key: "K".repeat(EDIT_LIMITS.text + 1) })).toBe(false);
    expect(accepts({ value: "a\nb" })).toBe(false);
    expect(accepts({ value: " " })).toBe(false);
    expect(accepts({ value: null })).toBe(true);
    expect(accepts({ value: "" })).toBe(false);
    expect(accepts({ properties: { lifecycle: "active" } })).toBe(false);
  });

  test("the target keys follow the model's kind functions", () => {
    const keys = [
      ...["element", "interface", "data", "capability", "org", "field", "role", "process"].flatMap(
        (namespace) => ["a", "a.b", "a.b.c", "a.b.c.d"].map((path) => `${namespace}:${path}`),
      ),
      "",
      "erp",
    ];
    for (const element of keys) {
      const key = element.startsWith("process:") ? "business_owner" : "lifecycle";
      const setProperty = { op: "setProperty", element, key, value: "x" };
      expect(EditOperationSchema.safeParse(setProperty).success, element).toBe(
        propertyTargetKind(element) !== undefined,
      );
      const setName = { op: "setElementField", element, name: "X" };
      expect(EditOperationSchema.safeParse(setName).success, element).toBe(
        elementFieldKind(element) !== undefined,
      );
    }
  });

  test("of a process setProperty sets only who answers for it", () => {
    const accepts = (key: string, value: string | null = "Leitung Einkauf") =>
      EditOperationSchema.safeParse({ op: "setProperty", element: "process:p2p", key, value })
        .success;
    expect(accepts("business_owner")).toBe(true);
    expect(accepts("business_owner", null)).toBe(true);
    for (const key of ["lifecycle", "review_status", "gdpr"]) expect(accepts(key), key).toBe(false);
  });

  test("freezes parsed operations", () => {
    const parsed = EditOperationSchema.parse({
      op: "removeStep",
      process: "process:o2c",
      step: "a",
    });
    expect(Object.isFrozen(parsed)).toBe(true);
  });
});

describe("summaries and failures", () => {
  test("OperationSummarySchema takes an operation name and plain params", () => {
    const summary = {
      op: "addLocalSystem",
      params: {
        department: "org:vertrieb",
        system: "element:vertrieb.x",
        usedBy: ["org:vertrieb"],
      },
    };
    expect(OperationSummarySchema.parse(summary)).toEqual(summary);
    expect(OperationSummarySchema.safeParse({ op: "rewrite", params: {} }).success).toBe(false);
    expect(
      OperationSummarySchema.safeParse({ op: "removeStep", params: { step: { id: "a" } } }).success,
    ).toBe(false);
  });

  test("EditFailureSchema and InvalidEditDetails take the closed list of reasons", () => {
    for (const reason of EDIT_FAILURE_REASONS) {
      expect(EditFailureSchema.safeParse({ reason, params: {} }).success, reason).toBe(true);
    }
    expect(EditFailureSchema.safeParse({ reason: "invalid", params: {} }).success).toBe(false);
    const details = { index: 2, reason: "id_taken", params: { suggestion: "crm_2" } };
    expect(InvalidEditDetails.parse(details)).toEqual(details);
    expect(InvalidEditDetails.safeParse({ ...details, index: -1 }).success).toBe(false);
  });
});

describe("edit routes' schemas", () => {
  const operation = { op: "removeStep", process: "process:o2c", step: "Task_Alt" } as const;

  const preview = {
    baseCommit: COMMIT,
    planHash: HASH,
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    changes: {
      added: [],
      removed: [],
      changed: [{ key: "process:o2c", kind: "process", department: "org:vertrieb", fields: [] }],
    },
    renamedKeys: {},
    introduced: [],
    resolved: [
      {
        code: "C4V-PR-002",
        severity: "error",
        params: { process: "process:o2c", step: "Task_Alt" },
        target: "process:o2c",
      },
    ],
    names: { "process:o2c": "Order-to-Cash" },
    parents: {},
    steps: { "process:o2c": { Task_Auftrag: "Auftrag erfassen" } },
    summaries: [{ op: "removeStep", params: { process: "process:o2c", step: "Task_Alt" } }],
    canSubmit: true,
  };

  test("EditTargetParams takes main, scenarios and proposals, never tags or commits", () => {
    for (const ref of ["main", "scenario/erp-2027", "proposal/42"]) {
      expect(EditTargetParams.safeParse({ ref }).success, ref).toBe(true);
    }
    for (const ref of ["snapshot/ist-2026-q4", COMMIT, "feature/x"]) {
      expect(EditableRef.safeParse(ref).success, ref).toBe(false);
    }
  });

  test("PreviewEditsRequest takes 1 to 50 operations", () => {
    const operations = Array.from({ length: EDIT_LIMITS.operations }, () => operation);
    expect(PreviewEditsRequest.parse({ operations }).operations).toHaveLength(50);
    expect(PreviewEditsRequest.safeParse({ operations: [] }).success).toBe(false);
    expect(PreviewEditsRequest.safeParse({ operations: [...operations, operation] }).success).toBe(
      false,
    );
    expect(PreviewEditsRequest.safeParse({ operations: [operation], ref: "main" }).success).toBe(
      false,
    );
  });

  test("EditPreview carries the plan, its findings, names and summaries", () => {
    expect(EditPreview.parse(preview)).toEqual(preview);
    expect(
      EditPreview.parse({
        ...preview,
        renamedKeys: { "element:einkauf.tool": "element:tool" },
      }).renamedKeys,
    ).toEqual({ "element:einkauf.tool": "element:tool" });
    expect(EditPreview.safeParse({ ...preview, baseCommit: null }).success).toBe(false);
    expect(EditPreview.safeParse({ ...preview, planHash: "" }).success).toBe(false);
    expect(
      EditPreview.safeParse({ ...preview, files: [{ path: "a.c4v", change: "renamed" }] }).success,
    ).toBe(false);
    expect(EditPreview.safeParse({ ...preview, renamedKeys: { tool: "element:x" } }).success).toBe(
      false,
    );
    const { summaries: _, ...withoutSummaries } = preview;
    expect(EditPreview.safeParse(withoutSummaries).success).toBe(false);
  });

  test("EditsChangedDetails carries the new preview", () => {
    expect(EditsChangedDetails.parse({ preview }).preview.planHash).toBe(HASH);
    expect(EditsChangedDetails.safeParse({}).success).toBe(false);
  });

  test("CommitEditsRequest takes the operations, the previewed head and plan hash", () => {
    const body = { operations: [operation], expectedHead: COMMIT, planHash: HASH };
    expect(CommitEditsRequest.parse(body)).toEqual(body);
    expect(CommitEditsRequest.parse({ ...body, message: "  Schritt entfernt " }).message).toBe(
      "Schritt entfernt",
    );
    expect(CommitEditsRequest.safeParse({ ...body, planHash: undefined }).success).toBe(false);
    expect(CommitEditsRequest.safeParse({ ...body, expectedHead: "main" }).success).toBe(false);
    expect(CommitEditsRequest.safeParse({ ...body, message: " " }).success).toBe(false);
    // The shared `CommitMessage` (1-4000), as on every other write that commits.
    expect(CommitEditsRequest.safeParse({ ...body, message: "x".repeat(4000) }).success).toBe(true);
    expect(CommitEditsRequest.safeParse({ ...body, message: "x".repeat(4001) }).success).toBe(
      false,
    );
    expect(CommitEditsRequest.safeParse({ ...body, origin: "review" }).success).toBe(false);
  });

  test("CommitEditsResponse names the new commit and its parent", () => {
    const response = { ref: "proposal/42", commit: COMMIT, parent: PARENT };
    expect(CommitEditsResponse.parse(response)).toEqual(response);
    expect(CommitEditsResponse.safeParse({ ...response, parent: null }).success).toBe(false);
  });

  test("PlanHash is an opaque token", () => {
    expect(PlanHash.safeParse(HASH).success).toBe(true);
    expect(PlanHash.safeParse("short").success).toBe(false);
    expect(PlanHash.safeParse("a/b+c=".repeat(4)).success).toBe(false);
  });
});

describe("createProposal from operations", () => {
  const operation = {
    op: "addLocalSystem",
    department: "org:vertrieb",
    name: "Angebotsrechner",
  } as const;
  const bpmn = { path: "departments/vertrieb/processes/x.bpmn", content: "<definitions/>" };
  const body = {
    source: "operations",
    title: "Angebotsrechner",
    target: "main",
    base: COMMIT,
    operations: [operation],
  } as const;

  test("CreateOperationsProposalRequest takes operations, extra files and a note", () => {
    expect(CreateOperationsProposalRequest.parse(body)).toEqual(body);
    const full = {
      ...body,
      title: " Angebotsrechner ",
      target: "scenario/erp-2027",
      extraChanges: { upsert: [bpmn] },
      note: "Nachricht an die IT",
    };
    expect(CreateOperationsProposalRequest.parse(full)).toEqual({
      ...full,
      title: "Angebotsrechner",
      extraChanges: { upsert: [bpmn], delete: [] },
    });
    expect(
      CreateOperationsProposalRequest.safeParse({ ...body, note: "x".repeat(4000) }).success,
    ).toBe(true);
  });

  test("CreateOperationsProposalRequest refuses an origin, text changes and bad fields", () => {
    for (const invalid of [
      { ...body, origin: "form" },
      { ...body, changes: { upsert: [bpmn] } },
      { ...body, baseCommit: COMMIT },
      { ...body, planHash: HASH },
      { ...body, base: "main" },
      { ...body, target: "proposal/7" },
      { ...body, title: "" },
      { ...body, title: "a\nb" },
      { ...body, note: "x".repeat(4001) },
      { ...body, operations: [] },
      { ...body, operations: Array.from({ length: EDIT_LIMITS.operations + 1 }, () => operation) },
      { ...body, operations: [{ op: "addLocalSystem", department: "vertrieb", name: "X" }] },
      { ...body, extraChanges: { upsert: [{ path: bpmn.path }] } },
    ]) {
      expect(
        CreateOperationsProposalRequest.safeParse(invalid).success,
        JSON.stringify(invalid),
      ).toBe(false);
    }
  });

  test("CreateProposalBody takes a change set (source left out or changes) or operations", () => {
    const changes = {
      title: "CRM",
      target: "main",
      baseCommit: COMMIT,
      changes: { upsert: [bpmn] },
      origin: "editor",
    } as const;
    expect(CreateProposalBody.parse(changes)).toEqual(CreateProposalRequest.parse(changes));
    expect(CreateProposalBody.parse({ ...changes, source: "changes" })).toMatchObject({
      source: "changes",
      origin: "editor",
    });
    expect(CreateProposalBody.parse(body)).toEqual(body);
    for (const invalid of [
      { ...changes, source: "operations" },
      { ...body, source: "changes" },
      { ...body, source: undefined },
      { ...body, source: "upload" },
    ]) {
      expect(CreateProposalBody.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
    expectTypeOf<
      Extract<z.output<typeof CreateProposalBody>, { source: "operations" }>
    >().toEqualTypeOf<z.output<typeof CreateOperationsProposalRequest>>();
  });
});

describe("commitToProposal from operations", () => {
  const operation = {
    op: "setDescription",
    element: "element:vertrieb.angebotsrechner",
    description: "Rechnet Angebote",
  } as const;
  const body = { source: "operations", expectedHead: COMMIT, operations: [operation] } as const;

  test("CommitOperationsToProposalRequest takes the planned head, operations and a message", () => {
    expect(CommitOperationsToProposalRequest.parse(body)).toEqual(body);
    expect(
      CommitOperationsToProposalRequest.parse({ ...body, message: " Rückfrage beantwortet " }),
    ).toEqual({ ...body, message: "Rückfrage beantwortet" });
  });

  test("CommitOperationsToProposalRequest refuses an origin, text changes and bad fields", () => {
    for (const invalid of [
      { ...body, origin: "form" },
      { ...body, changes: { upsert: [] } },
      { ...body, planHash: HASH },
      { ...body, expectedHead: "main" },
      { ...body, operations: [] },
      { ...body, operations: Array.from({ length: EDIT_LIMITS.operations + 1 }, () => operation) },
      { ...body, message: "" },
      { ...body, message: "x".repeat(4001) },
      { source: "operations", operations: [operation] },
    ]) {
      expect(
        CommitOperationsToProposalRequest.safeParse(invalid).success,
        JSON.stringify(invalid),
      ).toBe(false);
    }
  });

  test("CommitToProposalBody takes a change set (source left out or changes) or operations", () => {
    const changes = {
      expectedHead: COMMIT,
      changes: { upsert: [{ path: "departments/vertrieb/roles.c4v", content: "" }] },
      origin: "editor",
    } as const;
    expect(CommitToProposalBody.parse(changes)).toEqual(CommitToProposalRequest.parse(changes));
    expect(CommitToProposalBody.parse({ ...changes, source: "changes" })).toMatchObject({
      source: "changes",
      origin: "editor",
    });
    expect(CommitToProposalBody.parse(body)).toEqual(body);
    for (const invalid of [
      { ...changes, source: "operations" },
      { ...body, source: "changes" },
      { ...body, source: undefined },
      { ...body, source: "upload" },
    ]) {
      expect(CommitToProposalBody.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
    expectTypeOf<
      Extract<z.output<typeof CommitToProposalBody>, { source: "operations" }>
    >().toEqualTypeOf<z.output<typeof CommitOperationsToProposalRequest>>();
  });
});

test("declaration ids reject reserved words with field and retry guidance; soft values stay valid", () => {
  for (const id of ["system", "count", "manual", "masterData"]) {
    expect(
      EditOperationSchema.safeParse({
        op: "ensureDepartment",
        department: `org:${id}`,
        name: "New",
      }).success,
    ).toBe(false);
    const result = EditOperationSchema.safeParse({
      op: "addRole",
      department: "org:d",
      name: "New",
      id,
    });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues).toContainEqual(
        expect.objectContaining({
          path: ["id"],
          message: expect.stringMatching(/reserved.*[A-Za-z_]/i),
        }),
      );
  }
  expect(
    EditOperationSchema.safeParse({
      op: "addRole",
      department: "org:d",
      name: "New",
      id: "systems",
    }).success,
  ).toBe(true);
  expect(
    EditOperationSchema.safeParse({
      op: "addLocalInterface",
      department: "org:d",
      name: "New",
      source: "element:a",
      target: "element:b",
      protocol: "manual",
    }).success,
  ).toBe(true);
});

test("declaration ids accept the soft keywords of spec 1.1 and 1.2 (spec §2)", () => {
  for (const id of SOFT_KEYWORDS) {
    expect(
      EditOperationSchema.safeParse({ op: "addRole", department: "org:d", name: "New", id })
        .success,
      id,
    ).toBe(true);
    expect(
      EditOperationSchema.safeParse({ op: "ensureDepartment", department: `org:${id}`, name: "N" })
        .success,
      id,
    ).toBe(true);
  }
});

test("an unknown structured trigger reports its field and allowed values for a corrected retry", () => {
  const operation = {
    op: "addLocalInterface",
    department: "org:d",
    name: "New",
    source: "element:a",
    target: "element:b",
    trigger: { kind: "onDemand" },
  };
  const result = EditOperationSchema.safeParse(operation);
  expect(result.success).toBe(false);
  if (!result.success)
    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["trigger", "kind"],
        message: expect.stringContaining("ondemand"),
      }),
    );
  expect(
    EditOperationSchema.safeParse({ ...operation, trigger: { kind: "ondemand" } }).success,
  ).toBe(true);
});
