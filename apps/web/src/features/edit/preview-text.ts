/**
 * The plain-language preview of an edit (docs/design/README.md "Editing in Mein Bereich", preview
 * block), pure: one sentence per operation (`edit.summary.<op>`, from the `OperationSummary` the
 * server's plan carries), the changed elements, the findings the plan introduces and resolves (and
 * those of the head a form addresses that it keeps), the delta chips and the title a proposal gets
 * when nobody types one.
 */
import type { EditPreview } from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import {
  COLUMN_FIELDS,
  type ColumnField,
  type Diagnostic,
  DOCUMENT_KINDS,
  type EditParams,
  ELEMENT_FIELD_NAMES,
  type ElementField,
  isDocumentFinding,
  MEASURE_AGGREGATIONS,
  MEASURE_DIRECTIONS,
  MEASURE_FIELDS,
  type MeasureField,
  type OperationSummary,
  OVER_TIME_AGGREGATIONS,
  PROCESS_CATEGORIES,
  REPORT_FIELDS,
  REVIEW_STATUSES,
  type ReportField,
  SCHEMA_FIELDS,
  type SchemaField,
  SEVERITIES,
  TABLE_FIELDS,
  type TableField,
} from "@c4visual/model";
import { shortCommit } from "../../lib/refs";
import { type DiagnosticLabels, diagnosticMessage, type PreviewNames } from "../diagnostics/render";
import { proposalTitle } from "../editor/save";
import { findElement } from "../views/text";
import type { ChipTone } from "../views/ui/panel";
import {
  type EditTextOptions,
  type EditTextParams,
  groupLabel,
  headLabels,
  interpolate,
  plannedLabels,
} from "./labels";

/** A summary text key: `edit.summary.<op>` or one of its variants (`<op>_<variant>`). */
export type SummaryKey = Extract<ResourceKey<"ui">, `edit.summary.${string}`>;

function removed(params: EditParams): readonly string[] {
  const value = params.removed;
  return Array.isArray(value) ? value : [];
}

function listed(params: EditParams, name: string): boolean {
  const value = params[name];
  return Array.isArray(value) && value.length > 0;
}

/** The summary of `setElementField` per field (ADR-0032); its params hold exactly one. */
const ELEMENT_FIELD_SUMMARIES = {
  name: "edit.summary.setElementField_name",
  category: "edit.summary.setElementField_category",
  vendor: "edit.summary.setElementField_vendor",
  owner: "edit.summary.setElementField_owner",
  level: "edit.summary.setElementField_level",
  sites: "edit.summary.setElementField_sites",
  external: "edit.summary.setElementField_external",
  url: "edit.summary.setElementField_url",
  tags: "edit.summary.setElementField_tags",
  description: "edit.summary.setElementField_description",
  protocol: "edit.summary.setElementField_protocol",
  format: "edit.summary.setElementField_format",
  trigger: "edit.summary.setElementField_trigger",
  middleware: "edit.summary.setElementField_middleware",
  carries: "edit.summary.setElementField_carries",
  key: "edit.summary.setElementField_key",
  consumers: "edit.summary.setElementField_consumers",
  attributes: "edit.summary.setElementField_attributes",
  type: "edit.summary.setElementField_type",
  keyField: "edit.summary.setElementField_keyField",
  unit: "edit.summary.setElementField_unit",
  unitField: "edit.summary.setElementField_unitField",
  values: "edit.summary.setElementField_values",
  references: "edit.summary.setElementField_references",
  aliases: "edit.summary.setElementField_aliases",
  caveats: "edit.summary.setElementField_caveats",
} as const satisfies Record<ElementField, SummaryKey>;

/**
 * The summary of a cleared `setElementField` field: `null` lists it in `removed`, an
 * empty list is the field's empty value. `name`, `external` and `keyField` are never cleared.
 */
const ELEMENT_FIELD_REMOVED_SUMMARIES = {
  category: "edit.summary.setElementField_category_removed",
  vendor: "edit.summary.setElementField_vendor_removed",
  owner: "edit.summary.setElementField_owner_removed",
  level: "edit.summary.setElementField_level_removed",
  sites: "edit.summary.setElementField_sites_removed",
  url: "edit.summary.setElementField_url_removed",
  tags: "edit.summary.setElementField_tags_removed",
  description: "edit.summary.setElementField_description_removed",
  protocol: "edit.summary.setElementField_protocol_removed",
  format: "edit.summary.setElementField_format_removed",
  trigger: "edit.summary.setElementField_trigger_removed",
  middleware: "edit.summary.setElementField_middleware_removed",
  carries: "edit.summary.setElementField_carries_removed",
  key: "edit.summary.setElementField_key_removed",
  consumers: "edit.summary.setElementField_consumers_removed",
  attributes: "edit.summary.setElementField_attributes_removed",
  type: "edit.summary.setElementField_type_removed",
  unit: "edit.summary.setElementField_unit_removed",
  unitField: "edit.summary.setElementField_unitField_removed",
  values: "edit.summary.setElementField_values_removed",
  references: "edit.summary.setElementField_references_removed",
  aliases: "edit.summary.setElementField_aliases_removed",
  caveats: "edit.summary.setElementField_caveats_removed",
} as const satisfies Record<Exclude<ElementField, "name" | "external" | "keyField">, SummaryKey>;

function isRemovable(field: ElementField): field is keyof typeof ELEMENT_FIELD_REMOVED_SUMMARIES {
  return Object.hasOwn(ELEMENT_FIELD_REMOVED_SUMMARIES, field);
}

/**
 * `setElementField`: the text of its one field; `external: false`, a schedule and a cleared field
 * (`null` in `removed`, an empty list) read apart.
 */
function elementFieldKey(params: EditParams): SummaryKey {
  const cleared = ELEMENT_FIELD_NAMES.find(
    (name) =>
      removed(params).includes(name) ||
      (Array.isArray(params[name]) && (params[name] as readonly string[]).length === 0),
  );
  if (cleared !== undefined && isRemovable(cleared))
    return ELEMENT_FIELD_REMOVED_SUMMARIES[cleared];
  const field = ELEMENT_FIELD_NAMES.find((name) => params[name] !== undefined);
  if (field === undefined) return "edit.summary.setElementField";
  if (field === "external" && params.external === false) {
    return "edit.summary.setElementField_internal";
  }
  if (field === "keyField" && params.keyField === false) {
    return "edit.summary.setElementField_notKeyField";
  }
  if (field === "trigger" && params.trigger === "schedule") {
    return "edit.summary.setElementField_schedule";
  }
  return ELEMENT_FIELD_SUMMARIES[field];
}

/** The summary of `setMeasureField` per field, set and cleared. */
const MEASURE_FIELD_SUMMARIES = {
  description: [
    "edit.summary.setMeasureField_description",
    "edit.summary.setMeasureField_description_removed",
  ],
  unit: ["edit.summary.setMeasureField_unit", "edit.summary.setMeasureField_unit_removed"],
  direction: [
    "edit.summary.setMeasureField_direction",
    "edit.summary.setMeasureField_direction_removed",
  ],
  target: ["edit.summary.setMeasureField_target", "edit.summary.setMeasureField_target_removed"],
  aliases: ["edit.summary.setMeasureField_aliases", "edit.summary.setMeasureField_aliases_removed"],
  caveats: ["edit.summary.setMeasureField_caveats", "edit.summary.setMeasureField_caveats_removed"],
  questions: [
    "edit.summary.setMeasureField_questions",
    "edit.summary.setMeasureField_questions_removed",
  ],
  // The data links.
  from: ["edit.summary.setMeasureField_from", "edit.summary.setMeasureField_from_removed"],
  aggregation: [
    "edit.summary.setMeasureField_aggregation",
    "edit.summary.setMeasureField_aggregation_removed",
  ],
  time: ["edit.summary.setMeasureField_time", "edit.summary.setMeasureField_time_removed"],
  overTime: [
    "edit.summary.setMeasureField_overTime",
    "edit.summary.setMeasureField_overTime_removed",
  ],
  by: ["edit.summary.setMeasureField_by", "edit.summary.setMeasureField_by_removed"],
  where: ["edit.summary.setMeasureField_where", "edit.summary.setMeasureField_where_removed"],
  formula: ["edit.summary.setMeasureField_formula", "edit.summary.setMeasureField_formula_removed"],
} as const satisfies Record<MeasureField, readonly [SummaryKey, SummaryKey]>;

/** The summary of `setReportField` per field, set and cleared. */
const REPORT_FIELD_SUMMARIES = {
  system: ["edit.summary.setReportField_system", "edit.summary.setReportField_system_removed"],
  measures: [
    "edit.summary.setReportField_measures",
    "edit.summary.setReportField_measures_removed",
  ],
  recipients: [
    "edit.summary.setReportField_recipients",
    "edit.summary.setReportField_recipients_removed",
  ],
  schedule: [
    "edit.summary.setReportField_schedule",
    "edit.summary.setReportField_schedule_removed",
  ],
  description: [
    "edit.summary.setReportField_description",
    "edit.summary.setReportField_description_removed",
  ],
  aliases: ["edit.summary.setReportField_aliases", "edit.summary.setReportField_aliases_removed"],
} as const satisfies Record<ReportField, readonly [SummaryKey, SummaryKey]>;

/** The summary of `setSchemaField` per field, set and cleared. */
const SCHEMA_FIELD_SUMMARIES = {
  database: [
    "edit.summary.setSchemaField_database",
    "edit.summary.setSchemaField_database_removed",
  ],
  landing: ["edit.summary.setSchemaField_landing", "edit.summary.setSchemaField_landing_removed"],
  dialect: ["edit.summary.setSchemaField_dialect", "edit.summary.setSchemaField_dialect_removed"],
  caveats: ["edit.summary.setSchemaField_caveats", "edit.summary.setSchemaField_caveats_removed"],
} as const satisfies Record<SchemaField, readonly [SummaryKey, SummaryKey]>;

/** The summary of `setTableField` per field, set and cleared. */
const TABLE_FIELD_SUMMARIES = {
  holds: ["edit.summary.setTableField_holds", "edit.summary.setTableField_holds_removed"],
  loadsFrom: [
    "edit.summary.setTableField_loadsFrom",
    "edit.summary.setTableField_loadsFrom_removed",
  ],
  dbt: ["edit.summary.setTableField_dbt", "edit.summary.setTableField_dbt_removed"],
  kind: ["edit.summary.setTableField_kind", "edit.summary.setTableField_kind_removed"],
  caveats: ["edit.summary.setTableField_caveats", "edit.summary.setTableField_caveats_removed"],
} as const satisfies Record<TableField, readonly [SummaryKey, SummaryKey]>;

/** The summary of `setColumnField` per field, set and cleared (a flag set to `false`). */
const COLUMN_FIELD_SUMMARIES = {
  key: ["edit.summary.setColumnField_key", "edit.summary.setColumnField_key_removed"],
  datatype: [
    "edit.summary.setColumnField_datatype",
    "edit.summary.setColumnField_datatype_removed",
  ],
  maps: ["edit.summary.setColumnField_maps", "edit.summary.setColumnField_maps_removed"],
  references: [
    "edit.summary.setColumnField_references",
    "edit.summary.setColumnField_references_removed",
  ],
  surrogate: [
    "edit.summary.setColumnField_surrogate",
    "edit.summary.setColumnField_surrogate_removed",
  ],
  history: ["edit.summary.setColumnField_history", "edit.summary.setColumnField_history_removed"],
  caveats: ["edit.summary.setColumnField_caveats", "edit.summary.setColumnField_caveats_removed"],
} as const satisfies Record<ColumnField, readonly [SummaryKey, SummaryKey]>;

/**
 * `setMeasureField`, `setReportField` and the schema setters: the text of their one field,
 * set or cleared (`null` in `removed`, an empty list, a flag set to `false`); without a field the
 * plain change.
 */
function fieldKey<F extends string>(
  params: EditParams,
  fields: readonly F[],
  summaries: Readonly<Record<F, readonly [SummaryKey, SummaryKey]>>,
  fallback: SummaryKey,
): SummaryKey {
  const cleared = fields.find(
    (name) =>
      removed(params).includes(name) ||
      params[name] === false ||
      (Array.isArray(params[name]) && (params[name] as readonly string[]).length === 0),
  );
  if (cleared !== undefined) return summaries[cleared][1];
  const field = fields.find((name) => params[name] !== undefined);
  return field === undefined ? fallback : summaries[field][0];
}

/** The enum set (`enums`) of a `setElementField` value param, read in the audience's words. */
const ELEMENT_FIELD_ENUMS = {
  category: "systemCategory",
  protocol: "protocol",
  format: "format",
  trigger: "trigger",
  type: "fieldType",
} as const;

/**
 * The text of a summary: `edit.summary.<op>`, or the variant its params ask for (a removed field,
 * `maintains: false`, a manual handover (local or catalog), a purpose, the steps of a new process, the users of a new
 * local tool, a Stammdaten object's implicit group, the one field of `setElementField`, the origin of
 * new transaction data). Every kind of
 * `EDIT_OPERATION_KINDS` has its key; the type checks that each one exists.
 */
export function summaryKey(summary: OperationSummary): SummaryKey {
  const { params } = summary;
  switch (summary.op) {
    case "writeDepartmentText":
      return params.mode === "create"
        ? "edit.summary.writeDepartmentText_create"
        : params.mode === "append"
          ? "edit.summary.writeDepartmentText_append"
          : "edit.summary.writeDepartmentText";
    case "setDepartmentPartOf":
      return removed(params).includes("partOf")
        ? "edit.summary.setDepartmentPartOf_removed"
        : "edit.summary.setDepartmentPartOf";
    case "setDepartmentSites":
      return listed(params, "sites")
        ? "edit.summary.setDepartmentSites"
        : "edit.summary.setDepartmentSites_removed";
    case "setProcessCategory":
      return removed(params).includes("category")
        ? "edit.summary.setProcessCategory_removed"
        : "edit.summary.setProcessCategory";
    case "setProcessCapabilities":
      return listed(params, "capabilities")
        ? "edit.summary.setProcessCapabilities"
        : "edit.summary.setProcessCapabilities_removed";
    case "setDescription":
      return removed(params).includes("description")
        ? "edit.summary.setDescription_removed"
        : "edit.summary.setDescription";
    case "ensureDepartment":
      return "edit.summary.ensureDepartment";
    case "addRole":
      return listed(params, "uses") ? "edit.summary.addRole_uses" : "edit.summary.addRole";
    case "updateRole": {
      const name = params.name !== undefined;
      const countRemoved = removed(params).includes("count");
      if (name && countRemoved) return "edit.summary.updateRole_nameCountRemoved";
      if (name && params.count !== undefined) return "edit.summary.updateRole";
      if (name) return "edit.summary.updateRole_name";
      return countRemoved
        ? "edit.summary.updateRole_countRemoved"
        : "edit.summary.updateRole_count";
    }
    case "addUsage":
      return params.purpose === undefined
        ? "edit.summary.addUsage"
        : "edit.summary.addUsage_purpose";
    case "removeUsage":
      return "edit.summary.removeUsage";
    case "addLocalSystem":
      return listed(params, "usedBy")
        ? "edit.summary.addLocalSystem_usedBy"
        : "edit.summary.addLocalSystem";
    case "addLocalInterface":
      return params.protocol === "manual"
        ? "edit.summary.addLocalInterface_manual"
        : "edit.summary.addLocalInterface";
    case "addProcess":
      return listed(params, "steps") ? "edit.summary.addProcess_steps" : "edit.summary.addProcess";
    case "removeDeclaration":
      return "edit.summary.removeDeclaration";
    case "linkStep":
      if (typeof params.system === "string") return "edit.summary.linkStep_system";
      if (params.manual === true) return "edit.summary.linkStep_manual";
      return calledProcessKey(summary) ?? "edit.summary.linkStep";
    case "setLanePerformer":
      return removed(params).includes("performer")
        ? "edit.summary.setLanePerformer_removed"
        : "edit.summary.setLanePerformer";
    case "removeStep":
      return "edit.summary.removeStep";
    case "setProcessBpmn":
      return removed(params).includes("bpmn")
        ? "edit.summary.setProcessBpmn_removed"
        : "edit.summary.setProcessBpmn";
    case "mapLocal":
      return "edit.summary.mapLocal";
    case "promoteLocal":
      return "edit.summary.promoteLocal";
    case "setMaintainedBy":
      return params.maintains === false
        ? "edit.summary.setMaintainedBy_stops"
        : "edit.summary.setMaintainedBy";
    case "addSystem":
      return "edit.summary.addSystem";
    case "addInterface":
      return params.protocol === "manual"
        ? "edit.summary.addInterface_manual"
        : "edit.summary.addInterface";
    case "addMasterData":
      return "edit.summary.addMasterData";
    case "addMasterDataGroup":
      return typeof params.name === "string"
        ? "edit.summary.addMasterDataGroup"
        : "edit.summary.addMasterDataGroup_implicit";
    case "setElementField":
      return elementFieldKey(params);
    case "setProperty":
      if (params.key === "business_owner" && String(params.element).startsWith("process:"))
        return removed(params).includes("value")
          ? "edit.summary.setProperty_processOwner_removed"
          : "edit.summary.setProperty_processOwner";
      return removed(params).includes("value")
        ? "edit.summary.setProperty_removed"
        : "edit.summary.setProperty";
    case "addTransactionData":
      return typeof params.origin === "string"
        ? "edit.summary.addTransactionData_origin"
        : "edit.summary.addTransactionData";
    case "setOrigin":
      return "edit.summary.setOrigin";
    case "addSite":
      return "edit.summary.addSite";
    case "addCapability":
      return typeof params.parent === "string"
        ? "edit.summary.addCapability_parent"
        : "edit.summary.addCapability";
    case "supportCapability":
      return "edit.summary.supportCapability";
    case "renameProcess":
      return "edit.summary.renameProcess";
    case "addMeasure":
      return "edit.summary.addMeasure";
    case "addReport":
      return "edit.summary.addReport";
    case "setMeasureField":
      return fieldKey(
        params,
        MEASURE_FIELDS,
        MEASURE_FIELD_SUMMARIES,
        "edit.summary.setMeasureField",
      );
    case "setReportField":
      return fieldKey(params, REPORT_FIELDS, REPORT_FIELD_SUMMARIES, "edit.summary.setReportField");
    case "addField":
      return "edit.summary.addField";
    case "attributesToFields":
      return "edit.summary.attributesToFields";
    case "setGrain":
      return removed(params).includes("grain")
        ? "edit.summary.setGrain_removed"
        : "edit.summary.setGrain";
    case "setPartOf":
      return removed(params).includes("partOf")
        ? "edit.summary.setPartOf_removed"
        : "edit.summary.setPartOf";
    case "setSnapshot":
      return removed(params).includes("snapshot")
        ? "edit.summary.setSnapshot_removed"
        : "edit.summary.setSnapshot";
    case "addSchema":
      return "edit.summary.addSchema";
    case "addTable":
      return listed(params, "columns") ? "edit.summary.addTable_columns" : "edit.summary.addTable";
    case "addColumn":
      return "edit.summary.addColumn";
    case "setSchemaField":
      return fieldKey(params, SCHEMA_FIELDS, SCHEMA_FIELD_SUMMARIES, "edit.summary.setSchemaField");
    case "setTableField":
      return fieldKey(params, TABLE_FIELDS, TABLE_FIELD_SUMMARIES, "edit.summary.setTableField");
    case "setColumnField":
      return fieldKey(params, COLUMN_FIELDS, COLUMN_FIELD_SUMMARIES, "edit.summary.setColumnField");
    case "addValueStream":
      return listed(params, "stages")
        ? "edit.summary.addValueStream_stages"
        : "edit.summary.addValueStream";
    case "addStage":
      return typeof params.before === "string"
        ? "edit.summary.addStage_before"
        : "edit.summary.addStage";
    case "setProcessStage":
      return removed(params).includes("stage")
        ? "edit.summary.setProcessStage_removed"
        : "edit.summary.setProcessStage";
    case "addFollowUp":
      return "edit.summary.addFollowUp";
    case "removeFollowUp":
      return "edit.summary.removeFollowUp";
    case "declineHandOff":
      return "edit.summary.declineHandOff";
    case "removeProcess":
      return params.removeReferences === true
        ? "edit.summary.removeProcess_references"
        : "edit.summary.removeProcess";
    case "archiveProcess":
      return "edit.summary.archiveProcess";
    case "restoreProcess":
      return "edit.summary.restoreProcess";
    case "setProcessReviewStatus":
      return removed(params).includes("status")
        ? "edit.summary.setProcessReviewStatus_removed"
        : "edit.summary.setProcessReviewStatus";
    case "addDocument":
      if (Array.isArray(params.describes) && params.describes.length > 0)
        return "edit.summary.addDocument_describes";
      return params.department === undefined
        ? "edit.summary.addDocument_catalog"
        : "edit.summary.addDocument";
    case "renameDocument":
      return "edit.summary.renameDocument";
    case "setDocumentField":
      if (params.kind !== undefined) return "edit.summary.setDocumentField_kind";
      if (params.file !== undefined) return "edit.summary.setDocumentField_file";
      if (params.url !== undefined) return "edit.summary.setDocumentField_url";
      if (Array.isArray(params.describes))
        return params.describes.length > 0
          ? "edit.summary.setDocumentField_describes"
          : "edit.summary.setDocumentField_describes_removed";
      return "edit.summary.setDocumentField";
    case "removeDocument":
      return "edit.summary.removeDocument";
  }
}

/**
 * One operation in words ("Vertrieb pflegt Kontakt- und Vertriebsdaten (Kundenstamm)"): its
 * `summaryKey` with the params named for the audience (`headLabels`: elements the head has by
 * their current name, new ones by the preview's `names`).
 */
export function summaryText(
  summary: OperationSummary,
  names: PreviewNames,
  options: EditTextOptions,
  /** What the plan removes, where one is known. `options.model` is then the one it was planned on. */
  removed?: ReadonlySet<string>,
): string {
  const text = operationText(summary, names, options);
  // What happens to the documents of a step or a process that goes, as the person decided (#562).
  const documentsIn = (value: unknown) =>
    Array.isArray(value) ? (value as readonly string[]) : [];
  const { process, step } = summary.params;
  const [chosen, kept] = [summary.params.removeDocuments, summary.params.keepDocuments].map(
    documentsIn,
  ) as [readonly string[], readonly string[]];
  const going = chosen.filter((key) => removed === undefined || removed.has(key));
  // The plan is known: one that is gone by now is neither deleted nor kept, and one that has another place stays there, whatever was decided. One that only lost its places stays for the department.
  const placesOf = (key: string) => {
    const document = options.model === undefined ? undefined : findElement(options.model, key);
    return document?.kind === "document" ? document.describes : undefined;
  };
  const isElsewhere = (key: string) =>
    placesOf(key)?.some(
      (place) => place.target !== process || (typeof step === "string" && place.step !== step),
    ) === true;
  const staying = [...kept, ...chosen.filter((key) => !going.includes(key))].filter(
    (key) => placesOf(key) !== undefined,
  );
  const { keepDocuments, removeDocuments, stayingDocuments } = interpolate(
    {
      ...{ ...summary.params, removeDocuments: going },
      keepDocuments: removed === undefined ? kept : staying.filter((key) => !isElsewhere(key)),
      stayingDocuments: removed === undefined ? [] : staying.filter(isElsewhere),
    },
    headLabels(options, names),
    options,
  );
  return [
    text,
    ...(keepDocuments === undefined || keepDocuments === ""
      ? []
      : [options.t("edit.summaryDocuments.kept", { documents: keepDocuments })]),
    ...(removeDocuments === undefined || removeDocuments === ""
      ? []
      : [options.t("edit.summaryDocuments.removed", { documents: removeDocuments })]),
    ...(stayingDocuments === undefined || stayingDocuments === ""
      ? []
      : [options.t("edit.summaryDocuments.stays", { documents: stayingDocuments })]),
  ].join("; ");
}

function operationText(
  summary: OperationSummary,
  names: PreviewNames,
  options: EditTextOptions,
): string {
  const labels = headLabels(options, names);
  const values = interpolate(summary.params, labels, options);
  const kind = DOCUMENT_KINDS.find((value) => value === summary.params.kind);
  if ((summary.op === "addDocument" || summary.op === "setDocumentField") && kind !== undefined) {
    return options.t(summaryKey(summary), {
      ...values,
      kind: options.t(`documentKind.${kind}`, { ns: "enums" }),
    });
  }
  const category = PROCESS_CATEGORIES.find((value) => value === summary.params.category);
  if (summary.op === "setProcessCategory" && category !== undefined) {
    return options.t(summaryKey(summary), {
      ...values,
      category: options.t(`processCategory.${category}`, { ns: "enums" }),
    });
  }
  const status = REVIEW_STATUSES.find((value) => value === summary.params.status);
  if (summary.op === "setProcessReviewStatus" && status !== undefined) {
    return options.t(summaryKey(summary), {
      ...values,
      status: options.t(`review_status.${status}`, { ns: "enums" }),
    });
  }
  const direction = MEASURE_DIRECTIONS.find((value) => value === summary.params.direction);
  if (summary.op === "setMeasureField" && direction !== undefined) {
    return options.t(summaryKey(summary), {
      ...values,
      direction: options.t(`measureDirection.${direction}`, { ns: "enums" }),
    });
  }
  // A KPI's aggregation and its behaviour over time in the reader's words.
  const aggregation = MEASURE_AGGREGATIONS.find((value) => value === summary.params.aggregation);
  if (summary.op === "setMeasureField" && aggregation !== undefined) {
    return options.t(summaryKey(summary), {
      ...values,
      aggregation: options.t(`measureAggregation.${aggregation}`, { ns: "enums" }),
    });
  }
  const overTime = OVER_TIME_AGGREGATIONS.find((value) => value === summary.params.overTime);
  if (summary.op === "setMeasureField" && overTime !== undefined) {
    return options.t(summaryKey(summary), {
      ...values,
      overTime: options.t(`overTimeAggregation.${overTime}`, { ns: "enums" }),
    });
  }
  if (summary.op === "writeDepartmentText" && !labels.technical) {
    const key =
      summary.params.mode === "create"
        ? "edit.summary.writeDepartmentText_create_plain"
        : summary.params.mode === "append"
          ? "edit.summary.writeDepartmentText_append_plain"
          : "edit.summary.writeDepartmentText_plain";
    return options.t(key, { lines: values.lines });
  }
  const calledKey = calledProcessKey(summary);
  if (calledKey !== undefined && calledKey !== summaryKey(summary)) {
    // One `linkStep` may set the step's system (or manual work) and its called process: both are said.
    return [summaryKey(summary), calledKey]
      .map((key) => options.t(namelessKey(summary, values, labels, options, key) ?? key, values))
      .join("; ");
  }
  const group = summary.params.group;
  const params =
    typeof group === "string"
      ? { ...values, group: groupLabel(group, options, names, labels) }
      : values;
  if (summary.op === "setElementField" || summary.op === "setProperty") {
    return options.t(
      summaryKey(summary),
      elementFieldParams(summary, params, labels, names, options),
    );
  }
  return options.t(namelessKey(summary, values, labels, options) ?? summaryKey(summary), params);
}

/** What a `linkStep` says about the step's called process (`calls`), when it sets or removes it. */
function calledProcessKey({ op, params }: OperationSummary): SummaryKey | undefined {
  if (op !== "linkStep") return undefined;
  if (typeof params.calls === "string") return "edit.summary.linkStep_calls";
  return removed(params).includes("calls") ? "edit.summary.linkStep_calls_removed" : undefined;
}

/**
 * The summaries that name a step or a lane, and their wording without that name: "Einen Schritt
 * aus „Sonderbedarf“ entfernen", "Disponent/in übernimmt eine Lane in „Liefermahnung“" (live run
 * of 2026-11-17). Only Experts read step and lane ids.
 */
const NAMELESS_SUMMARIES: Partial<Record<SummaryKey, SummaryKey>> = {
  "edit.summary.linkStep": "edit.summary.linkStep_unnamed",
  "edit.summary.linkStep_calls": "edit.summary.linkStep_calls_unnamed",
  "edit.summary.linkStep_calls_removed": "edit.summary.linkStep_calls_removed_unnamed",
  "edit.summary.linkStep_manual": "edit.summary.linkStep_manual_unnamed",
  "edit.summary.linkStep_system": "edit.summary.linkStep_system_unnamed",
  "edit.summary.removeStep": "edit.summary.removeStep_unnamed",
  "edit.summary.setLanePerformer": "edit.summary.setLanePerformer_unnamed",
  "edit.summary.setLanePerformer_removed": "edit.summary.setLanePerformer_removed_unnamed",
};

/**
 * For readers who are not Experts, the nameless wording of a summary whose step or lane has no
 * name the page knows (its label would be the step's or the lane's id); `undefined` otherwise.
 */
function namelessKey(
  summary: OperationSummary,
  values: EditTextParams,
  labels: DiagnosticLabels,
  options: Pick<EditTextOptions, "laneName">,
  key: SummaryKey = summaryKey(summary),
): SummaryKey | undefined {
  if (labels.technical) return undefined;
  const { step, lane, process } = summary.params;
  const unnamed =
    (typeof step === "string" && values.step === step) ||
    (typeof lane === "string" &&
      (typeof process !== "string" || options.laneName?.(process, lane) === undefined));
  return unnamed ? NAMELESS_SUMMARIES[key] : undefined;
}

/**
 * The params of `setElementField` and `setProperty` (ADR-0032): a Stammdaten group named as
 * `setMaintainedBy` names it ("Disposition (Material)"), and for readers who are not Experts a
 * category, protocol, format or trigger in their words (`enums`).
 */
function elementFieldParams(
  summary: OperationSummary,
  values: EditTextParams,
  labels: DiagnosticLabels,
  names: PreviewNames,
  options: EditTextOptions,
): EditTextParams {
  const element = summary.params.element;
  const params: Record<string, string | number> = { ...values };
  if (typeof element === "string" && element.startsWith("data:")) {
    params.element = groupLabel(element, options, names, labels);
  }
  if (!labels.technical) {
    for (const [name, set] of Object.entries(ELEMENT_FIELD_ENUMS)) {
      const value = summary.params[name];
      if (typeof value === "string") {
        params[name] = options.t(`${set}.${value}`, { ns: "enums", defaultValue: value });
      }
    }
  }
  return params;
}

/**
 * The title of a proposal nobody typed one for (VORSCHLAG suggests it; the section forms and the
 * Expert's "Als Vorschlag speichern" have no title field): the first summary, with "und 2 weitere
 * Änderungen" for more, cut to the title's 120 characters (`proposalTitle`).
 */
export function suggestedTitle(summaries: readonly string[], options: EditTextOptions): string {
  const [first, ...rest] = summaries;
  if (first === undefined) return "";
  const text =
    rest.length === 0 ? first : options.t("edit.proposal.titleMore", { first, count: rest.length });
  return proposalTitle(text, "");
}

/** Summaries ÄNDERUNGEN lists in the panel; more are counted ("und 3 weitere Änderungen"). */
export const MAX_PANEL_SUMMARIES = 24;

/** Summaries the change line of a section footer names; more are counted. */
export const MAX_FOOTER_SUMMARIES = 3;

/**
 * The summaries a preview shows, at most `max`, and "und 2 weitere Änderungen" for the rest; none
 * when the plan writes no file ("Die Änderung ändert nichts." says so instead).
 */
export function shownSummaries(
  text: Pick<EditPreviewText, "summaries" | "nothing">,
  max: number,
  options: Pick<EditTextOptions, "t">,
): { readonly shown: readonly string[]; readonly more?: string } {
  if (text.nothing !== undefined) return { shown: [] };
  const shown = text.summaries.slice(0, max);
  const rest = text.summaries.length - shown.length;
  return rest > 0
    ? { shown, more: options.t("edit.preview.moreChanges", { count: rest }) }
    : { shown };
}

/**
 * The change line of a section footer: what the edit changes, in the summaries' words,
 * before the delta chips and the findings sentence: "Außendienst nutzt künftig CRM; Anzahl der
 * Rolle Außendienst auf 12 setzen", at most `MAX_FOOTER_SUMMARIES` and then "und 2 weitere
 * Änderungen". `undefined` when there is nothing to name.
 */
export function sectionChangeLine(
  text: Pick<EditPreviewText, "summaries" | "nothing">,
  options: Pick<EditTextOptions, "t">,
): string | undefined {
  const { shown, more } = shownSummaries(text, MAX_FOOTER_SUMMARIES, options);
  if (shown.length === 0) return undefined;
  const line = shown.join("; ");
  return more === undefined ? line : `${line} ${more}`;
}

/** A delta chip of the preview: "Keine neuen Fehler" (OK) or "1 neuer Fehler", "2 neu", "1 behoben". */
export interface EditPreviewChip {
  readonly text: string;
  readonly tone: ChipTone;
}

export type EditFindingState = "introduced" | "resolved" | "remains";

/** The chip under a finding's severity word in BEFUNDE. */
export const FINDING_CHIPS = {
  introduced: "edit.preview.finding.introduced",
  resolved: "edit.preview.finding.resolved",
  remains: "edit.preview.finding.remains",
} as const satisfies Record<EditFindingState, ResourceKey<"ui">>;

/**
 * A finding of BEFUNDE: introduced ("neu") or resolved ("behoben") by the plan, or a finding of the
 * head the form's change is about that the plan keeps ("bleibt", `EditFormDefinition.remains`).
 */
export interface EditFindingText {
  readonly diagnostic: Diagnostic;
  readonly state: EditFindingState;
  /** The diagnostic's message for the audience, without its documented-handover hint. */
  readonly message: string;
  /**
   * The 12px line of a Medienbruch a manual interface documents (`manualInterfaces`):
   * "Die Übergabe ist als manuelle Schnittstelle „Angebot CRM → ERP“ dokumentiert." (the
   * renderer's documented-handover hint).
   */
  readonly hint?: string;
}

/** The preview in words, as the preview block and the section footers show it. */
export interface EditPreviewText {
  /** "Geprüft gegen main, Stand 9b31e07". */
  readonly base: string;
  /** The delta chips, in the Editor's order: errors, new findings, resolved ones. */
  readonly chips: readonly EditPreviewChip[];
  /** ÄNDERUNGEN: one sentence per operation, in request order. */
  readonly summaries: readonly string[];
  /** The changed elements: "Neu: …", "Geändert: …", "Entfernt: …" (only groups with elements). */
  readonly elements: readonly string[];
  /** BEFUNDE: the kept findings the form is about, the introduced ones, then the resolved ones. */
  readonly findings: readonly EditFindingText[];
  /** Introduced findings of severity `error`: the "no new errors" gate refuses the submit. */
  readonly introducedErrors: number;
  /** How many findings of the head the plan resolves. */
  readonly resolvedCount: number;
  /** "Die Änderung ändert nichts." when the plan writes no file. */
  readonly nothing?: string;
  /** The suggested proposal title (`suggestedTitle`). */
  readonly title: string;
}

/** Element names per change group; more than this are counted ("und 3 weitere"). */
const MAX_ELEMENT_NAMES = 24;

const ELEMENT_GROUPS = [
  ["added", "edit.preview.elements.added"],
  ["changed", "edit.preview.elements.changed"],
  ["removed", "edit.preview.elements.removed"],
] as const;

function elementLines(
  preview: EditPreview,
  labels: DiagnosticLabels,
  options: EditTextOptions,
): string[] {
  const lines: string[] = [];
  for (const [group, key] of ELEMENT_GROUPS) {
    const keys = preview.changes[group].map((entry) => entry.key);
    if (keys.length === 0) continue;
    const shown = keys.slice(0, MAX_ELEMENT_NAMES).map(labels.element);
    const more = keys.length - shown.length;
    const elements =
      more > 0
        ? [...shown, options.t("edit.preview.more", { number: more })].join(", ")
        : shown.join(", ");
    lines.push(options.t(key, { elements }));
  }
  return lines;
}

function deltaChips(
  introduced: number,
  errors: number,
  resolved: number,
  options: EditTextOptions,
): EditPreviewChip[] {
  const chips: EditPreviewChip[] = [
    errors === 0
      ? { text: options.t("edit.preview.noNewErrors"), tone: "ok" }
      : { text: options.t("edit.preview.newErrors", { count: errors }), tone: "error" },
  ];
  if (introduced > 0) {
    chips.push({
      text: options.t("edit.preview.introduced", { number: introduced }),
      tone: "neutral",
    });
  }
  if (resolved > 0) {
    chips.push({ text: options.t("edit.preview.resolved", { number: resolved }), tone: "ok" });
  }
  return chips;
}

/**
 * A finding in words: its message, and the hint of a documented handover as its own line (the
 * design's 12px line under the message) instead of appended to it. Both come from the one renderer
 * (`diagnosticMessage`, ADR-0029): the hint is what the message with `manualInterfaces` adds to the
 * one without.
 */
function findingText(
  diagnostic: Diagnostic,
  state: EditFindingState,
  labels: DiagnosticLabels,
  options: EditTextOptions,
): EditFindingText {
  const full = diagnosticMessage(options.locale, diagnostic, labels);
  const { manualInterfaces, ...params } = diagnostic.params;
  if (!Array.isArray(manualInterfaces) || manualInterfaces.length === 0) {
    return { diagnostic, state, message: full };
  }
  const message = diagnosticMessage(options.locale, { ...diagnostic, params }, labels);
  const hint = full.startsWith(`${message} `) ? full.slice(message.length + 1) : "";
  return hint === "" ? { diagnostic, state, message: full } : { diagnostic, state, message, hint };
}

/**
 * The `EditPreview` of `ref` in words for the audience: the base line, the delta chips, the
 * summaries, the changed elements (named from the plan: `plannedLabels`), the findings with their
 * messages (the head's `remains` the form addresses and the plan keeps, then the introduced and
 * the resolved ones), the counts the submit buttons need and the suggested title.
 */
export function editPreviewText(
  preview: EditPreview,
  ref: string,
  options: EditTextOptions,
  remains: readonly Diagnostic[] = [],
): EditPreviewText {
  const labels = plannedLabels(options, preview);
  const finding = (diagnostic: Diagnostic, state: EditFindingState): EditFindingText =>
    findingText(diagnostic, state, labels, options);
  const introducedErrors = preview.introduced.filter(
    (diagnostic) => diagnostic.severity === "error",
  ).length;
  const removed = new Set<string>(preview.changes.removed.map(({ key }) => key));
  const summaries = preview.summaries.map((summary) =>
    summaryText(summary, preview, options, removed),
  );
  return {
    base: options.t("edit.preview.base", { ref, commit: shortCommit(preview.baseCommit) }),
    chips: deltaChips(
      preview.introduced.length,
      introducedErrors,
      preview.resolved.length,
      options,
    ),
    summaries,
    elements: elementLines(preview, labels, options),
    findings: [
      ...remains.map((diagnostic) => finding(diagnostic, "remains")),
      ...preview.introduced.map((diagnostic) => finding(diagnostic, "introduced")),
      ...preview.resolved.map((diagnostic) => finding(diagnostic, "resolved")),
    ],
    introducedErrors,
    resolvedCount: preview.resolved.length,
    ...(preview.files.length === 0 ? { nothing: options.t("edit.preview.nothing") } : {}),
    title: suggestedTitle(summaries, options),
  };
}

/**
 * The one sentence of a section edit mode's footer, after the delta chips (docs/design/README.md
 * "Section edit modes"): the most severe new finding with its severity ("Warnung: Medienbruch, …"), of
 * several the first, and one about a missing document only when there is no other,
 * else the first resolved one ("Behoben: …"), else "Befunde unverändert"; a plan that writes no
 * file says so. Findings in any other state are ignored.
 */
export function sectionDeltaLine(text: EditPreviewText, options: EditTextOptions): string {
  if (text.nothing !== undefined) return text.nothing;
  // Chosen by state, not by position: any further state (a kept finding) does not change which
  // finding the line names.
  const rank = ({ diagnostic }: EditPreviewText["findings"][number]) =>
    SEVERITIES.indexOf(diagnostic.severity) * 2 + (isDocumentFinding(diagnostic) ? 1 : 0);
  const [introduced] = text.findings
    .filter((finding) => finding.state === "introduced")
    .sort((a, b) => rank(a) - rank(b));
  if (introduced !== undefined) {
    return options.t("edit.section.introduced", {
      severity: options.t(`diagnostics.severity.${introduced.diagnostic.severity}`),
      message: introduced.message,
    });
  }
  const resolved = text.findings.find((finding) => finding.state === "resolved");
  if (resolved !== undefined) {
    return options.t("edit.section.resolved", { message: resolved.message });
  }
  return options.t("edit.section.unchanged");
}
