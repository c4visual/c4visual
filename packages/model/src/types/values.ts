/**
 * Value sets of the DSL (spec §7–§13). In the DSL they are identifiers checked by the validator,
 * not keywords. Open sets are typed `string` and list their known values; closed sets are unions.
 */

/**
 * ISA-95 levels (spec §7, §11), a closed set: 4 business (ERP) · 3 operations (MES) ·
 * 2 supervisory · 1 control · 0 process.
 */
export const ISA_LEVELS = [0, 1, 2, 3, 4] as const;

/** ISA-95 level: 4 business (ERP) · 3 operations (MES) · 2 supervisory · 1 control · 0 process. */
export type IsaLevel = (typeof ISA_LEVELS)[number];

/** Known system `category` values (spec §7). Open set: they drive icons and the default level. */
export const KNOWN_SYSTEM_CATEGORIES = [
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
] as const;

/** Known interface `protocol` values (spec §9). Open set; `manual` raises C4V-IF-002. */
export const KNOWN_INTERFACE_PROTOCOLS = [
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
] as const;

/** Known interface `format` values (spec §9). Open set. */
export const KNOWN_DATA_FORMATS = [
  "json",
  "xml",
  "csv",
  "xlsx",
  "edifact",
  "idoc",
  "pdf",
  "binary",
  "other",
] as const;

/** Asset `kind` values (spec §11). */
export const ASSET_KINDS = [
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
] as const;

export type AssetKind = (typeof ASSET_KINDS)[number];

/** Document `kind` values in a department (spec §13, spec 1.6): how something is done or tested. */
export const DEPARTMENT_DOCUMENT_KINDS = ["work_instruction", "test_case"] as const;

/** Document `kind` values in the catalog (spec §13, spec 1.6): how a system is used and set right. */
export const CATALOG_DOCUMENT_KINDS = ["system_guide"] as const;

/** The `kind` values that fit a document of a department, or with `undefined` one of the catalog. */
export function documentKindsAt(department: string | undefined): readonly DocumentKind[] {
  return department === undefined ? CATALOG_DOCUMENT_KINDS : DEPARTMENT_DOCUMENT_KINDS;
}

/** Every document `kind`; which of them fit depends on the place (C4V-VAL-001). */
export const DOCUMENT_KINDS = [...DEPARTMENT_DOCUMENT_KINDS, ...CATALOG_DOCUMENT_KINDS] as const;

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Process `category` values (spec §13): Kern-, Unterstützungs-, Managementprozess. */
export const PROCESS_CATEGORIES = ["core", "support", "management"] as const;

export type ProcessCategory = (typeof PROCESS_CATEGORIES)[number];

/** Measure `direction` (spec §12, spec 1.1): which way the number gets better. */
export const MEASURE_DIRECTIONS = ["up", "down"] as const;

export type MeasureDirection = (typeof MEASURE_DIRECTIONS)[number];

/**
 * Measure `aggregation` (spec §12, spec 1.1): how the records of the measure's data are
 * aggregated. `sum`, `average`, `min` and `max` need a numeric field (C4V-KPI-003); `count` counts
 * records and `distinct` distinct values, also of a whole transactionData or masterData.
 */
export const MEASURE_AGGREGATIONS = ["sum", "count", "distinct", "average", "min", "max"] as const;

export type MeasureAggregation = (typeof MEASURE_AGGREGATIONS)[number];

/**
 * Measure `overTime` (spec §12, spec 1.1): how the measure is aggregated over time. `last` (or
 * `first`, `average`) for a measure over a periodic snapshot, whose records are never summed over
 * months (C4V-KPI-006 asks for one there).
 */
export const OVER_TIME_AGGREGATIONS = ["sum", "last", "first", "average"] as const;

export type OverTimeAggregation = (typeof OVER_TIME_AGGREGATIONS)[number];

/**
 * The operators of a measure's `where` filter (spec §12, spec 1.1): `in` keeps the records whose
 * field holds one of the values, `notIn` (written `not in`) the others.
 */
export const FILTER_OPERATORS = ["in", "notIn"] as const;

export type FilterOperator = (typeof FILTER_OPERATORS)[number];

/**
 * Transaction data `snapshot` kinds (spec §8, spec 1.1): `periodic` marks records that are
 * periodic snapshots (a Bestand or offene Posten at each period's end), never summed over time.
 * Accumulating snapshots are not part of spec 1.1.
 */
export const SNAPSHOT_KINDS = ["periodic"] as const;

export type SnapshotKind = (typeof SNAPSHOT_KINDS)[number];

/**
 * Field `type` values (spec §8, spec 1.1): what a field holds. `amount` and `quantity` carry a
 * unit (`unit`); `code` is a code from a code list (`value`) or a code table (`references`);
 * `site` and `legalEntity` are org dimensions, conformed by construction: the hierarchy Werk →
 * Gesellschaft → Unternehmen comes from the org statements (spec §6), never from a reference.
 */
export const FIELD_TYPES = [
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
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

/**
 * SQL dialects (spec §8, spec 1.2, ADR-0042 §9): the closed set of a schema's `dialect`, which
 * overrides the dialect its container's `technology` gives (`dialectOfTechnology`). The dialect
 * decides how physical names compare (`foldIdentifier`) and are quoted (`quoteIdentifier`).
 */
export const SQL_DIALECTS = [
  "tsql",
  "postgres",
  "oracle",
  "hana",
  "db2",
  "snowflake",
  "databricks",
  "bigquery",
  "duckdb",
] as const;

export type SqlDialect = (typeof SQL_DIALECTS)[number];

/**
 * The validity columns of a dimension (spec §8, spec 1.2, ADR-0042 §4): the closed set of a
 * column's `history`. `from` and `to` bound a half-open interval [from, to), `current` flags the
 * current version.
 */
export const HISTORY_ROLES = ["from", "to", "current"] as const;

export type HistoryRole = (typeof HISTORY_ROLES)[number];

/**
 * Table kinds (spec §8, spec 1.2, ADR-0042 §6): the closed set of a table's `kind`. `date` is the
 * date dimension (`dateDimensionColumn`). Roles (source, fact, dimension) are derived, never a
 * kind.
 */
export const TABLE_KINDS = ["date"] as const;

export type TableKind = (typeof TABLE_KINDS)[number];

/**
 * The roles of a table (spec §8, spec 1.2, ADR-0042 §2), derived, never declared (`tableRole`): a
 * `source` table, and the DWH tables: a `fact` (it holds transaction data), a `dimension` (master
 * data, an org dimension or `kind date`) and `dwh`, a DWH table that is neither.
 */
export const TABLE_ROLES = ["source", "fact", "dimension", "dwh"] as const;

export type TableRole = (typeof TABLE_ROLES)[number];

/**
 * An org dimension (spec §8): a field of `type site` or `type legalEntity`, and what a table that
 * `holds site` or `holds legalEntity` stores (spec 1.2, ADR-0042 §5).
 */
export type OrgDimension = "site" | "legalEntity";

/** Interface `trigger` kinds (spec §9). */
export const TRIGGER_KINDS = ["event", "manual", "ondemand", "schedule"] as const;

/** Interface `trigger`; `schedule` carries its free text (`schedule "alle 15 Minuten"`). */
export type Trigger =
  | { readonly kind: "event" | "manual" | "ondemand" }
  | { readonly kind: "schedule"; readonly schedule: string };

/** Default ISA-95 level of a system by category (spec §7): mes/wms → 3, scada → 2, else 4. */
export function defaultSystemLevel(category: string | undefined): IsaLevel {
  switch (category) {
    case "mes":
    case "wms":
      return 3;
    case "scada":
      return 2;
    default:
      return 4;
  }
}

/**
 * Default ISA-95 level of an asset by kind (spec §11): machine/plc/sensor/robot/agv → 1,
 * hmi/scada/terminal/gateway → 2. `other` and a missing kind have no default.
 */
export function defaultAssetLevel(kind: AssetKind | undefined): IsaLevel | undefined {
  switch (kind) {
    case "machine":
    case "plc":
    case "sensor":
    case "robot":
    case "agv":
      return 1;
    case "hmi":
    case "scada":
    case "terminal":
    case "gateway":
      return 2;
    default:
      return undefined;
  }
}
