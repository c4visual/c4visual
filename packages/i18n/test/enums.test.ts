import { locales, resources } from "@c4visual/i18n";
import { expect, test } from "vitest";

/** The value sets of the DSL spec, by enums key. Update together with the spec. */
const valueSets: Record<string, readonly string[]> = {
  // §11: asset `kind`
  assetKind: [
    "machine",
    "plc",
    "hmi",
    "scada",
    "terminal",
    "gateway",
    "sensor",
    "robot",
    "agv",
    "other",
  ],
  // §15: the `reason` of C4V-PR-007 (an enum param of the diagnostic, not a DSL value)
  bpmnParseError: [
    "doctype",
    "invalid",
    "notBpmn",
    "tooDeep",
    "unsupportedElement",
    "unsupportedId",
  ],
  // §5: well-known property `criticality`
  criticality: ["low", "medium", "high", "critical"],
  // §15: the `dbtProblem` of C4V-SRC-018 (an enum param of the diagnostic, not a DSL value)
  dbtNameProblem: ["invalid", "duplicate"],
  // §8: schema `dialect` (spec 1.2)
  dialect: [
    "tsql",
    "postgres",
    "oracle",
    "hana",
    "db2",
    "snowflake",
    "databricks",
    "bigquery",
    "duckdb",
  ],
  // §5: well-known property `disposition`
  disposition: ["keep", "invest", "migrate", "retire"],
  // §13: document `kind` (spec 1.6), a department's, then the catalog's
  documentKind: ["work_instruction", "test_case", "system_guide"],
  // §15: the `textProblem` of C4V-DOC-001 and the `unreadable` of C4V-DOC-005 (enum params)
  documentTextProblem: ["missing", "outside", "neither", "both"],
  documentUnreadable: ["encoding", "size", "name"],
  // C4V-VAL-009: whether the last day to give notice has passed
  noticeDay: ["open", "missed"],
  // §4: declarations per namespace
  elementKind: [
    "company",
    "legalEntity",
    "site",
    "department",
    "system",
    "actor",
    "zone",
    "asset",
    "module",
    "container",
    "component",
    "masterData",
    "group",
    "transactionData",
    "interface",
    "capability",
    "process",
    "role",
    "measure",
    "report",
    "field",
    "schema",
    "table",
    "column",
    // §13: value streams and their stages (spec 1.3)
    "valueStream",
    "stage",
    // §13: documents (spec 1.6)
    "document",
  ],
  // §8: field `type` (spec 1.1)
  fieldType: [
    "text",
    "number",
    "amount",
    "quantity",
    "date",
    "datetime",
    "boolean",
    "code",
    "site",
    "legalEntity",
  ],
  // §12: measure `where` operators (spec 1.1; `notIn` is written `not in`)
  filterOperator: ["in", "notIn"],
  // A set flag in the element facts (not a DSL value set): a field's `key`
  flag: ["yes"],
  // §9: interface `format`
  format: ["json", "xml", "csv", "xlsx", "edifact", "idoc", "pdf", "binary", "other"],
  // §8: column `history` (spec 1.2)
  history: ["from", "to", "current"],
  // §5: well-known property `hosting`
  hosting: ["on_premises", "private_cloud", "saas", "hybrid", "external_provider"],
  // §7 and §11: ISA-95 `level`
  level: ["0", "1", "2", "3", "4"],
  // §5: well-known property `lifecycle`
  lifecycle: ["planned", "active", "phase_out", "end_of_life"],
  // §12: measure `aggregation` (spec 1.1)
  measureAggregation: ["sum", "count", "distinct", "average", "min", "max"],
  // §12: measure `direction` (spec 1.1)
  measureDirection: ["up", "down"],
  // §12: measure `overTime` (spec 1.1)
  overTimeAggregation: ["sum", "last", "first", "average"],
  // §13: process `category`
  processCategory: ["core", "support", "management"],
  // §15: the `valueFormat` of C4V-VAL-005 (an enum param of the diagnostic, not a DSL value)
  propertyFormat: ["date", "integer", "number"],
  // §9: interface `protocol`
  protocol: [
    "rest",
    "soap",
    "odata",
    "graphql",
    "rfc",
    "idoc",
    "file",
    "sftp",
    "db",
    "mq",
    "mqtt",
    "opcua",
    "modbus",
    "as2",
    "oftp2",
    "email",
    "manual",
    "other",
  ],
  // §8: transaction data `snapshot` (spec 1.1)
  snapshotKind: ["periodic"],
  // §7: system `category`
  systemCategory: [
    "erp",
    "mes",
    "plm",
    "cad",
    "crm",
    "wms",
    "dms",
    "qms",
    "bi",
    "edi",
    "ecommerce",
    "hr",
    "office",
    "spreadsheet",
    "database",
    "logistics",
    "scada",
    "other",
  ],
  // §5: well-known property `review_status` (spec 1.3, #402)
  review_status: ["draft", "in_review", "approved", "rework"],
  // §8: table `kind` (spec 1.2)
  tableKind: ["date"],
  // §8: the derived roles of a table (spec 1.2), also the `role` of C4V-SRC-017
  tableRole: ["source", "fact", "dimension", "dwh"],
  // §13: how a step misses its stage's target, the `targetMiss` of C4V-VS-010 (spec 1.4)
  targetMiss: ["outside", "avoided"],
  // §9: interface `trigger`
  trigger: ["event", "manual", "ondemand", "schedule"],
  // §5: the well-known property keys
  wellKnownProperty: [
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
  ],
};

test("enums label exactly the value sets of the spec", () => {
  for (const locale of locales) {
    const enums: Record<string, object> = resources[locale].enums;
    expect(Object.keys(enums).sort(), locale).toEqual(Object.keys(valueSets).sort());
    for (const [name, values] of Object.entries(valueSets)) {
      expect(Object.keys(enums[name] ?? {}).sort(), `${locale}:${name}`).toEqual(
        [...values].sort(),
      );
    }
  }
});
